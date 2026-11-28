import logging
from pathlib import Path
from uuid import uuid4

import chromadb
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.integrations import (
    MissingGeminiApiKeyError,
    create_chroma_client,
    create_chroma_collection,
    create_gemini_client,
)
from app.models import Document
from app.schemas.rag import DocumentResponse
from app.services.gemini import GeminiServiceError, embed_texts
from app.services.pdf_processing import PdfProcessingError, chunk_pages, extract_pdf_pages
from app.settings import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/documents", tags=["documents"])


@router.post("", response_model=DocumentResponse, status_code=201)
def upload_document(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    settings = get_settings()
    filename = _safe_filename(file.filename)
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Only PDF files are supported.")

    pdf_bytes = file.file.read(settings.max_upload_size_bytes + 1)
    if len(pdf_bytes) > settings.max_upload_size_bytes:
        raise HTTPException(status_code=413, detail="The PDF exceeds the upload size limit.")
    if not pdf_bytes.startswith(b"%PDF-"):
        raise HTTPException(status_code=415, detail="The uploaded file is not a PDF.")

    try:
        pages = extract_pdf_pages(pdf_bytes)
    except PdfProcessingError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    chunks = chunk_pages(
        pages,
        chunk_size=settings.chunk_size_chars,
        chunk_overlap=settings.chunk_overlap_chars,
    )
    if not chunks:
        raise HTTPException(
            status_code=422,
            detail="No extractable text was found. Scanned PDFs requiring OCR are not supported.",
        )

    try:
        gemini_client = create_gemini_client(settings)
    except MissingGeminiApiKeyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    try:
        embeddings = embed_texts(
            gemini_client,
            [chunk.text for chunk in chunks],
            task="RETRIEVAL_DOCUMENT",
            settings=settings,
        )
    except GeminiServiceError as exc:
        logger.warning("Gemini embedding failed for uploaded PDF: %s", exc)
        raise HTTPException(
            status_code=502,
            detail="The embedding service could not process this PDF.",
        ) from exc
    finally:
        gemini_client.close()

    document_id = str(uuid4())
    chunk_ids = [f"{document_id}:{chunk.index}" for chunk in chunks]
    metadatas = [
        {
            "document_id": document_id,
            "filename": filename,
            "page_number": chunk.page_number,
            "chunk_index": chunk.index,
        }
        for chunk in chunks
    ]

    storage_path = (settings.upload_directory / f"{document_id}.pdf").resolve()
    try:
        storage_path.parent.mkdir(parents=True, exist_ok=True)
        storage_path.write_bytes(pdf_bytes)
    except OSError as exc:
        logger.exception("Could not save uploaded PDF")
        raise HTTPException(
            status_code=500,
            detail="The uploaded PDF could not be saved.",
        ) from exc

    chroma_client = None
    collection = None
    try:
        chroma_client = create_chroma_client(settings)
        collection = create_chroma_collection(chroma_client, settings)
        collection.add(
            ids=chunk_ids,
            embeddings=embeddings,
            documents=[chunk.text for chunk in chunks],
            metadatas=metadatas,
        )

        document = Document(
            id=document_id,
            filename=filename,
            storage_path=str(storage_path),
            content_type=file.content_type or "application/pdf",
            size_bytes=len(pdf_bytes),
            status="indexed",
            page_count=len(pages),
            chunk_count=len(chunks),
        )
        db.add(document)
        db.commit()
        return _document_response(document)
    except chromadb.errors.ChromaError as exc:
        db.rollback()
        _delete_vectors(collection, chunk_ids)
        _delete_file(storage_path)
        logger.exception("ChromaDB could not index uploaded PDF")
        raise HTTPException(
            status_code=503,
            detail="The vector database could not index this PDF.",
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        _delete_vectors(collection, chunk_ids)
        _delete_file(storage_path)
        logger.exception("SQLite could not save uploaded document metadata")
        raise HTTPException(
            status_code=500,
            detail="The document metadata could not be saved.",
        ) from exc
    except OSError as exc:
        db.rollback()
        _delete_vectors(collection, chunk_ids)
        _delete_file(storage_path)
        logger.exception("Could not access local vector storage")
        raise HTTPException(
            status_code=500,
            detail="Local vector storage could not be accessed.",
        ) from exc
    finally:
        if chroma_client is not None:
            chroma_client.close()


@router.get("", response_model=list[DocumentResponse])
def list_documents(db: Session = Depends(get_db)) -> list[DocumentResponse]:
    documents = db.scalars(select(Document).order_by(Document.created_at.desc())).all()
    return [_document_response(document) for document in documents]


def _safe_filename(filename: str | None) -> str:
    if not filename:
        raise HTTPException(status_code=422, detail="A filename is required.")
    return filename.replace("\\", "/").rsplit("/", maxsplit=1)[-1]


def _document_response(document: Document) -> DocumentResponse:
    if document.page_count is None:
        raise ValueError("An indexed document must have a page count.")
    return DocumentResponse(
        id=document.id,
        filename=document.filename,
        content_type=document.content_type,
        size_bytes=document.size_bytes,
        status="indexed",
        page_count=document.page_count,
        chunk_count=document.chunk_count,
    )


def _delete_vectors(
    collection: chromadb.Collection | None,
    chunk_ids: list[str],
) -> None:
    if collection is None:
        return
    try:
        collection.delete(ids=chunk_ids)
    except chromadb.errors.ChromaError:
        logger.exception("Failed to clean up vector data after indexing failure")


def _delete_file(storage_path: Path) -> None:
    try:
        storage_path.unlink(missing_ok=True)
    except OSError:
        logger.exception("Failed to clean up uploaded PDF after indexing failure")
