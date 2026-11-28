import logging
from typing import Any

import chromadb
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.database import get_db
from app.integrations import (
    MissingGeminiApiKeyError,
    create_chroma_client,
    create_chroma_collection,
    create_gemini_client,
)
from app.schemas.execution import PipelineRunRequest
from app.schemas.rag import (
    FALLBACK_ANSWER,
    ChatRequest,
    ChatResponse,
    Citation,
    RetrievedChunk,
)
from app.services.gemini import GeminiServiceError
from app.services.rag import answer_question
from app.settings import get_settings
from app.routers.pipelines import run_saved_pipeline, stream_saved_pipeline

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/chat", tags=["chat"])


@router.post("", response_model=ChatResponse)
def chat(
    request: ChatRequest,
    db: Session = Depends(get_db),
) -> ChatResponse:
    if request.pipeline_id is not None:
        execution = run_saved_pipeline(
            request.pipeline_id,
            PipelineRunRequest(inputs={"query": request.query}),
            db,
        )
        output = execution.output_data or {}
        raw_citations = output.get("citations", [])
        citations = [
            Citation.model_validate(item)
            for item in raw_citations
            if isinstance(item, dict)
        ]
        raw_chunks: list[dict[str, Any]] = []
        for event in execution.trace:
            if (
                event.node_type == "semantic_retriever"
                and event.status == "completed"
                and event.output is not None
            ):
                node_chunks = event.output.get("chunks", [])
                if isinstance(node_chunks, list):
                    raw_chunks = [
                        item for item in node_chunks if isinstance(item, dict)
                    ]
        retrieved_chunks = [
            RetrievedChunk.model_validate(item) for item in raw_chunks
        ]
        answer = output.get("answer")
        return ChatResponse(
            answer=answer if isinstance(answer, str) else FALLBACK_ANSWER,
            grounded=bool(output.get("grounded", False)),
            citations=citations,
            retrieved_chunks=retrieved_chunks,
            execution=execution,
        )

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


@router.post("/stream")
def stream_chat(
    request: ChatRequest,
    db: Session = Depends(get_db),
) -> StreamingResponse:
    if request.pipeline_id is None:
        raise HTTPException(
            status_code=422,
            detail="pipelineId is required to stream a workflow-backed chat.",
        )
    return stream_saved_pipeline(
        request.pipeline_id,
        PipelineRunRequest(inputs={"query": request.query}),
        db,
    )
