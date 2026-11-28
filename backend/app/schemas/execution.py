from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from app.schemas.pipeline import PipelineModel


class PipelineRunRequest(PipelineModel):
    inputs: dict[str, Any] = Field(default_factory=dict)


class PipelineNodeTrace(PipelineModel):
    node_id: str
    node_type: str
    status: Literal["pending", "running", "completed", "failed", "skipped"]
    input: dict[str, Any] = Field(default_factory=dict)
    output: dict[str, Any] | None = None
    error: str | None = None
    duration_ms: int = Field(default=0, ge=0)
    started_at: datetime | None = None
    completed_at: datetime | None = None


class ExecutionResponse(PipelineModel):
    id: str
    pipeline_id: str
    status: Literal["pending", "running", "completed", "failed"]
    input_data: dict[str, Any] | None = None
    output_data: dict[str, Any] | None = None
    trace: list[PipelineNodeTrace]
    error: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    duration_ms: int | None = Field(default=None, ge=0)
