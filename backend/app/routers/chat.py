import logging

import chromadb
from fastapi import APIRouter, HTTPException

from app.integrations import (
    MissingGeminiApiKeyError,
    create_chroma_client,
    create_chroma_collection,
    create_gemini_client,
)
from app.schemas.rag import ChatRequest, ChatResponse
from app.services.gemini import GeminiServiceError
from app.services.rag import answer_question
from app.settings import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/chat", tags=["chat"])


@router.post("", response_model=ChatResponse)
def chat(request: ChatRequest) -> ChatResponse:
    settings = get_settings()
    try:
        gemini_client = create_gemini_client(settings)
    except MissingGeminiApiKeyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    chroma_client = None
    try:
        chroma_client = create_chroma_client(settings)
        collection = create_chroma_collection(chroma_client, settings)
        return answer_question(
            query=request.query,
            collection=collection,
            gemini_client=gemini_client,
            top_k=request.top_k,
            settings=settings,
        )
    except GeminiServiceError as exc:
        logger.warning("Gemini failed while answering a question: %s", exc)
        raise HTTPException(
            status_code=502,
            detail="Gemini could not process the question.",
        ) from exc
    except chromadb.errors.ChromaError as exc:
        logger.exception("ChromaDB failed while retrieving documents")
        raise HTTPException(
            status_code=503,
            detail="The vector database could not retrieve documents.",
        ) from exc
    finally:
        gemini_client.close()
        if chroma_client is not None:
            chroma_client.close()
