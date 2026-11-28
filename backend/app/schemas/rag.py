from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import Field, StringConstraints

from app.schemas.execution import ExecutionResponse
from app.schemas.pipeline import PipelineModel

FALLBACK_ANSWER = (
    "I couldn't find enough information in the indexed documents to answer that question."
)


class DocumentResponse(PipelineModel):
    id: str
    project_id: str | None = None
    filename: str
    content_type: str
    size_bytes: int
    status: Literal["uploaded", "processing", "indexed", "failed"]
    page_count: int | None = None
    chunk_count: int
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime
    updated_at: datetime


class ChatRequest(PipelineModel):
    query: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)
    ]
    top_k: int | None = Field(default=None, ge=1, le=10)
    pipeline_id: str | None = Field(default=None, min_length=1)


class RetrievedChunk(PipelineModel):
    source_id: str
    chunk_id: str
    document_id: str
    filename: str
    page_number: int = Field(ge=1)
    rank: int = Field(ge=1)
    similarity_score: float = Field(ge=-1, le=1)
    text: str


class Citation(PipelineModel):
    source_id: str
    document_id: str
    filename: str
    page_number: int = Field(ge=1)
    similarity_score: float = Field(ge=-1, le=1)
    text: str


class GroundingChecks(PipelineModel):
    evidence_retrieved: bool
    evidence_above_threshold: bool
    model_supported: bool | None
    citations_present: bool
    citations_valid: bool | None
    answer_nonempty: bool | None


class ChatTimings(PipelineModel):
    embedding_ms: int | None = Field(default=None, ge=0)
    retrieval_ms: int | None = Field(default=None, ge=0)
    prompt_construction_ms: int | None = Field(default=None, ge=0)
    generation_ms: int | None = Field(default=None, ge=0)
    total_ms: int | None = Field(default=None, ge=0)


class ChatResponse(PipelineModel):
    answer: str
    grounded: bool
    citations: list[Citation]
    retrieved_chunks: list[RetrievedChunk]
    prompt: str | None = None
    timings: ChatTimings | None = None
    grounding_checks: GroundingChecks | None = None
    execution: ExecutionResponse | None = None


class GroundedAnswerDraft(PipelineModel):
    supported: bool
    answer: str
    citation_ids: list[str] = Field(default_factory=list)
