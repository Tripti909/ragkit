from enum import Enum
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)
from pydantic.alias_generators import to_camel

NonEmptyString = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1)
]


class PipelineModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        extra="forbid",
        populate_by_name=True,
    )


class PipelineNodeType(str, Enum):
    DOCUMENT_LOADER = "document_loader"
    URL_LOADER = "url_loader"
    TEXT_INPUT = "text_input"
    DOCUMENT_PARSER = "document_parser"
    TEXT_CLEANER = "text_cleaner"
    TEXT_SPLITTER = "text_splitter"
    METADATA_EXTRACTOR = "metadata_extractor"
    EMBEDDING_GENERATOR = "embedding_generator"
    VECTOR_DATABASE = "vector_database"
    DOCUMENT_STORE = "document_store"
    SEMANTIC_RETRIEVER = "semantic_retriever"
    SIMILARITY_SEARCH = "similarity_search"
    RERANKER = "reranker"
    LLM = "llm"
    PROMPT_TEMPLATE = "prompt_template"
    CONTEXT_BUILDER = "context_builder"
    ANSWER_GENERATOR = "answer_generator"
    CITATION_GENERATOR = "citation_generator"
    CHAT_OUTPUT = "chat_output"


class PipelinePosition(PipelineModel):
    x: float = Field(allow_inf_nan=False)
    y: float = Field(allow_inf_nan=False)


class PipelineNode(PipelineModel):
    id: NonEmptyString
    type: PipelineNodeType
    config: dict[str, Any] = Field(default_factory=dict)
    position: PipelinePosition


class PipelineEdge(PipelineModel):
    id: NonEmptyString
    source: NonEmptyString
    target: NonEmptyString
    source_handle: NonEmptyString | None = None
    target_handle: NonEmptyString | None = None


class PipelineExecutionSettings(PipelineModel):
    timeout_seconds: int = Field(default=300, gt=0)
    fail_fast: bool = True


class PipelineDefinition(PipelineModel):
    id: NonEmptyString
    name: NonEmptyString
    schema_version: Literal["1.0"] = "1.0"
    revision: int = Field(default=1, ge=1)
    nodes: list[PipelineNode]
    edges: list[PipelineEdge] = Field(default_factory=list)
    execution_settings: PipelineExecutionSettings = Field(
        default_factory=PipelineExecutionSettings
    )

    @model_validator(mode="after")
    def validate_graph_references(self) -> "PipelineDefinition":
        node_ids = [node.id for node in self.nodes]
        if len(node_ids) != len(set(node_ids)):
            raise ValueError("node ids must be unique")

        edge_ids = [edge.id for edge in self.edges]
        if len(edge_ids) != len(set(edge_ids)):
            raise ValueError("edge ids must be unique")

        known_node_ids = set(node_ids)
        connections: set[tuple[str, str, str | None, str | None]] = set()
        for edge in self.edges:
            if edge.source not in known_node_ids or edge.target not in known_node_ids:
                raise ValueError(
                    f"edge '{edge.id}' must reference existing source and target nodes"
                )
            if edge.source == edge.target:
                raise ValueError(f"edge '{edge.id}' cannot connect a node to itself")

            connection = (
                edge.source,
                edge.target,
                edge.source_handle,
                edge.target_handle,
            )
            if connection in connections:
                raise ValueError(f"edge '{edge.id}' duplicates an existing connection")
            connections.add(connection)

        return self
