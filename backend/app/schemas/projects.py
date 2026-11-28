from datetime import datetime
from typing import Annotated

from pydantic import Field, StringConstraints, model_validator

from app.schemas.pipeline import PipelineModel

ProjectName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
]
ProjectDescription = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=10_000)
]


class ProjectCreate(PipelineModel):
    name: ProjectName
    description: ProjectDescription | None = None


class ProjectUpdate(PipelineModel):
    name: ProjectName | None = None
    description: ProjectDescription | None = None

    @model_validator(mode="after")
    def validate_changes(self) -> "ProjectUpdate":
        if not self.model_fields_set:
            raise ValueError("At least one project field must be provided.")
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("Project name cannot be null.")
        return self


class ProjectResponse(PipelineModel):
    id: str
    name: str
    description: str | None
    document_count: int = Field(ge=0)
    pipeline_count: int = Field(ge=0)
    created_at: datetime
    updated_at: datetime
