import logging
from pathlib import Path
from uuid import UUID, uuid4

import chromadb
from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
)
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
from app.models import (
    Document,
    Project,
    SHARED_DEMO_PROJECT_ID,
    utc_now,
)
from app.schemas.rag import DocumentResponse
from app.services.gemini import GeminiServiceError, embed_texts
from app.services.pdf_processing import PdfProcessingError, chunk_pages, extract_pdf_pages
from app.settings import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/documents", tags=["documents"])


def _embedding_failure_detail(exc: GeminiServiceError) -> str:
    provider_error = exc.__cause__
    status_code = getattr(provider_error, "code", None)
    if status_code in {401, 403}:
        return (
            "Gemini rejected the API key or embedding access. Check the API key "
            "and Gemini API access for its Google project."
        )
    if status_code == 429:
        return (
            "Gemini embedding quota or rate limit was reached. Check the project's "
            "embedding quota and try again later."
        )
    if isinstance(status_code, int) and status_code >= 500:
        return "Gemini embeddings are temporarily unavailable. Please try again later."
    return "The embedding service could not process this PDF."


@router.post("", response_model=DocumentResponse, status_code=201)
def upload_document(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    project_id: str | None = Form(default=None, alias="projectId"),
) -> DocumentResponse:
    settings = get_settings()
    filename = _safe_filename(file.filename)
    if project_id is None:
        project_id = SHARED_DEMO_PROJECT_ID
    if project_id is not None and db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Project was not found.")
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
        logger.warning(
            "Gemini embedding failed for uploaded PDF: %s",
            exc.__cause__ or exc,
        )
        raise HTTPException(
            status_code=502,
            detail=_embedding_failure_detail(exc),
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
            project_id=project_id,
            filename=filename,
            storage_path=str(storage_path),
            content_type=file.content_type or "application/pdf",
            size_bytes=len(pdf_bytes),
            status="indexed",
            page_count=len(pages),
            chunk_count=len(chunks),
            document_metadata={
                "source": "upload",
                "indexed_at": utc_now().isoformat(),
                "page_count": len(pages),
                "chunk_count": len(chunks),
            },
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
def list_documents(
    db: Session = Depends(get_db),
    project_id: str | None = Query(default=None, alias="projectId"),
) -> list[DocumentResponse]:
    statement = select(Document).order_by(Document.created_at.desc())
    if project_id is not None:
        statement = statement.where(Document.project_id == project_id)
    documents = db.scalars(statement).all()
    return [_document_response(document) for document in documents]


@router.post("/{document_id}/reindex", response_model=DocumentResponse)
def reindex_document(
    document_id: str,
    db: Session = Depends(get_db),
) -> DocumentResponse:
    document = db.get(Document, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Document was not found.")

    settings = get_settings()
    storage_path = _document_storage_path(document, settings.upload_directory)
    try:
        pdf_bytes = storage_path.read_bytes()
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=404,
            detail="The original PDF is missing and cannot be re-indexed.",
        ) from exc
    except OSError as exc:
        logger.exception("Could not read the stored PDF for re-indexing")
        raise HTTPException(
            status_code=500,
            detail="The stored PDF could not be read.",
        ) from exc
    if len(pdf_bytes) > settings.max_upload_size_bytes:
        raise HTTPException(status_code=413, detail="The stored PDF exceeds the size limit.")
    if not pdf_bytes.startswith(b"%PDF-"):
        raise HTTPException(status_code=422, detail="The stored file is not a valid PDF.")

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
            detail="No extractable text was found in the stored PDF.",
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
        logger.warning(
            "Gemini embedding failed while re-indexing %s: %s",
            document_id,
            exc.__cause__ or exc,
        )
        raise HTTPException(
            status_code=502,
            detail=_embedding_failure_detail(exc),
        ) from exc
    finally:
        gemini_client.close()

    chunk_ids = [f"{document_id}:{chunk.index}" for chunk in chunks]
    metadatas = [
        {
            "document_id": document_id,
            "filename": document.filename,
            "page_number": chunk.page_number,
            "chunk_index": chunk.index,
        }
        for chunk in chunks
    ]
    chroma_client = None
    try:
        chroma_client = create_chroma_client(settings)
        collection = create_chroma_collection(chroma_client, settings)
        existing_ids = collection.get(
            where={"document_id": document_id},
            include=[],
        ).get("ids", [])
        collection.upsert(
            ids=chunk_ids,
            embeddings=embeddings,
            documents=[chunk.text for chunk in chunks],
            metadatas=metadatas,
        )
        stale_ids = sorted(set(existing_ids) - set(chunk_ids))
        if stale_ids:
            collection.delete(ids=stale_ids)

        document.size_bytes = len(pdf_bytes)
        document.status = "indexed"
        document.page_count = len(pages)
        document.chunk_count = len(chunks)
        document.document_metadata = {
            **(document.document_metadata or {}),
            "indexed_at": utc_now().isoformat(),
            "page_count": len(pages),
            "chunk_count": len(chunks),
        }
        try:
            db.commit()
        except SQLAlchemyError as exc:
            db.rollback()
            logger.exception("Could not save document metadata after re-indexing")
            raise HTTPException(
                status_code=500,
                detail="The PDF was re-indexed but its metadata could not be saved. Re-index it again to retry.",
            ) from exc
        return _document_response(document)
    except chromadb.errors.ChromaError as exc:
        logger.exception("ChromaDB failed while re-indexing document %s", document_id)
        raise HTTPException(
            status_code=503,
            detail="The vector database could not re-index this PDF.",
        ) from exc
    finally:
        if chroma_client is not None:
            chroma_client.close()


@router.delete("/{document_id}", status_code=204)
def delete_document(
    document_id: str,
    db: Session = Depends(get_db),
) -> Response:
    try:
        normalized_id = str(UUID(document_id))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Document was not found.") from exc

    settings = get_settings()
    document = db.get(Document, normalized_id)
    storage_path = (
        _document_storage_path(document, settings.upload_directory)
        if document is not None
        else (settings.upload_directory / f"{normalized_id}.pdf").resolve()
    )
    chroma_client = None
    try:
        chroma_client = create_chroma_client(settings)
        collection = create_chroma_collection(chroma_client, settings)
        collection.delete(where={"document_id": normalized_id})
    except (chromadb.errors.ChromaError, OSError) as exc:
        logger.exception("Could not delete vectors for document %s", normalized_id)
        raise HTTPException(
            status_code=503,
            detail="Vector cleanup failed. The document record and file are still present; retry this DELETE request.",
        ) from exc
    finally:
        if chroma_client is not None:
            chroma_client.close()

    try:
        storage_path.unlink(missing_ok=True)
    except OSError as exc:
        logger.exception("Could not delete stored PDF for document %s", normalized_id)
        raise HTTPException(
            status_code=500,
            detail="The vectors were removed, but the document record is still present. File cleanup failed; retry this DELETE request.",
        ) from exc

    if document is not None:
        db.delete(document)
        try:
            db.commit()
        except SQLAlchemyError as exc:
            db.rollback()
            logger.exception("Could not delete document metadata")
            raise HTTPException(
                status_code=500,
                detail="The PDF and vectors were removed, but the document record could not be deleted. Retry this DELETE request.",
            ) from exc
    return Response(status_code=204)


def _safe_filename(filename: str | None) -> str:
    if not filename:
        raise HTTPException(status_code=422, detail="A filename is required.")
    return filename.replace("\\", "/").rsplit("/", maxsplit=1)[-1]


def _document_response(document: Document) -> DocumentResponse:
    return DocumentResponse(
        id=document.id,
        project_id=document.project_id,
        filename=document.filename,
        content_type=document.content_type,
        size_bytes=document.size_bytes,
        status=document.status,
        page_count=document.page_count,
        chunk_count=document.chunk_count,
        metadata=document.document_metadata,
        created_at=document.created_at,
        updated_at=document.updated_at,
    )


def _document_storage_path(document: Document, upload_directory: Path) -> Path:
    root = upload_directory.resolve()
    storage_path = Path(document.storage_path).resolve()
    if not storage_path.is_relative_to(root):
        raise HTTPException(
            status_code=500,
            detail="The stored document path is outside the configured upload directory.",
        )
    return storage_path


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
