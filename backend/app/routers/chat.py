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
    ChatTimings,
    ChatRequest,
    ChatResponse,
    Citation,
    GroundingChecks,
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
        prompt = None
        node_timings: dict[str, int] = {}
        for event in execution.trace:
            if event.status != "completed":
                continue
            if event.node_type == "prompt_template" and event.output is not None:
                node_prompt = event.output.get("prompt")
                if isinstance(node_prompt, str):
                    prompt = node_prompt
            timing_key = {
                "semantic_retriever": "retrieval_ms",
                "prompt_template": "prompt_construction_ms",
                "llm": "generation_ms",
            }.get(event.node_type)
            if timing_key is not None:
                node_timings[timing_key] = event.duration_ms
        source_ids = {chunk.source_id for chunk in retrieved_chunks}
        citations_valid = bool(citations) and all(
            citation.source_id in source_ids for citation in citations
        )
        return ChatResponse(
            answer=answer if isinstance(answer, str) else FALLBACK_ANSWER,
            grounded=bool(output.get("grounded", False)),
            citations=citations,
            retrieved_chunks=retrieved_chunks,
            prompt=prompt,
            timings=ChatTimings(
                retrieval_ms=node_timings.get("retrieval_ms"),
                prompt_construction_ms=node_timings.get("prompt_construction_ms"),
                generation_ms=node_timings.get("generation_ms"),
                total_ms=execution.duration_ms,
            ),
            grounding_checks=GroundingChecks(
                evidence_retrieved=bool(retrieved_chunks),
                evidence_above_threshold=bool(retrieved_chunks),
                model_supported=None,
                citations_present=bool(citations),
                citations_valid=citations_valid,
                answer_nonempty=bool(answer) if isinstance(answer, str) else False,
            ),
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
