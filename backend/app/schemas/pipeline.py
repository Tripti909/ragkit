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
ProjectReference = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=36)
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


class DocumentLoaderNodeConfig(PipelineModel):
    source: Literal["knowledge_base", "uploaded_files"] = "knowledge_base"
    file_ids: str = ""


class TextSplitterNodeConfig(PipelineModel):
    chunk_size: int = Field(default=1000, ge=1)
    chunk_overlap: int = Field(default=150, ge=0)

    @model_validator(mode="after")
    def validate_overlap(self) -> "TextSplitterNodeConfig":
        if self.chunk_overlap >= self.chunk_size:
            raise ValueError("chunkOverlap must be less than chunkSize")
        return self


class EmbeddingGeneratorNodeConfig(PipelineModel):
    model: NonEmptyString = "default"


class VectorDatabaseNodeConfig(PipelineModel):
    collection_name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=3, max_length=63)
    ] = "ragkit-documents"
    distance_metric: Literal["cosine", "euclidean"] = "cosine"


class SemanticRetrieverNodeConfig(PipelineModel):
    top_k: int = Field(default=5, ge=1, le=50)
    score_threshold: float = Field(default=0.65, ge=0, le=1)


class PromptTemplateNodeConfig(PipelineModel):
    template: NonEmptyString = (
        "Answer using only the supplied context.\n\n"
        "Context:\n{{context}}\n\nQuestion:\n{{question}}"
    )


class LlmNodeConfig(PipelineModel):
    model: NonEmptyString = "default"
    temperature: float = Field(default=0.2, ge=0, le=2)


class ChatOutputNodeConfig(PipelineModel):
    response_format: Literal["markdown", "plain_text"] = "markdown"


EXECUTABLE_NODE_CONFIGS: dict[PipelineNodeType, type[PipelineModel]] = {
    PipelineNodeType.DOCUMENT_LOADER: DocumentLoaderNodeConfig,
    PipelineNodeType.TEXT_SPLITTER: TextSplitterNodeConfig,
    PipelineNodeType.EMBEDDING_GENERATOR: EmbeddingGeneratorNodeConfig,
    PipelineNodeType.VECTOR_DATABASE: VectorDatabaseNodeConfig,
    PipelineNodeType.SEMANTIC_RETRIEVER: SemanticRetrieverNodeConfig,
    PipelineNodeType.PROMPT_TEMPLATE: PromptTemplateNodeConfig,
    PipelineNodeType.LLM: LlmNodeConfig,
    PipelineNodeType.CHAT_OUTPUT: ChatOutputNodeConfig,
}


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
    project_id: ProjectReference | None = None
    schema_version: Literal["1.0"] = "1.0"
    revision: int = Field(default=1, ge=1)
    nodes: list[PipelineNode] = Field(min_length=1)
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

        _topological_node_ids(self.nodes, self.edges)
        for node in self.nodes:
            config_model = EXECUTABLE_NODE_CONFIGS.get(node.type)
            if config_model is not None:
                node.config = config_model.model_validate(node.config).model_dump(
                    mode="json",
                    by_alias=True,
                )

        return self

    def execution_order(self) -> list[PipelineNode]:
        nodes_by_id = {node.id: node for node in self.nodes}
        return [
            nodes_by_id[node_id]
            for node_id in _topological_node_ids(self.nodes, self.edges)
        ]


def _topological_node_ids(
    nodes: list[PipelineNode],
    edges: list[PipelineEdge],
) -> list[str]:
    node_order = {node.id: index for index, node in enumerate(nodes)}
    children: dict[str, list[str]] = {node.id: [] for node in nodes}
    indegree = {node.id: 0 for node in nodes}
    for edge in edges:
        children[edge.source].append(edge.target)
        indegree[edge.target] += 1

    ready = sorted(
        (node_id for node_id, degree in indegree.items() if degree == 0),
        key=node_order.__getitem__,
    )
    ordered: list[str] = []
    while ready:
        node_id = ready.pop(0)
        ordered.append(node_id)
        for child_id in children[node_id]:
            indegree[child_id] -= 1
            if indegree[child_id] == 0:
                ready.append(child_id)
                ready.sort(key=node_order.__getitem__)

    if len(ordered) != len(nodes):
        raise ValueError("pipeline graph must not contain cycles")
    return ordered
