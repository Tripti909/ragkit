import logging
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Literal

import chromadb
from google import genai
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.integrations import (
    MissingGeminiApiKeyError,
    create_chroma_client,
    create_chroma_collection,
    create_gemini_client,
)
from app.models import Document
from app.schemas.pipeline import (
    EXECUTABLE_NODE_CONFIGS,
    PipelineDefinition,
    PipelineNode,
    PipelineNodeType,
)
from app.schemas.rag import FALLBACK_ANSWER
from app.services.gemini import (
    EmbeddingTask,
    GeminiServiceError,
    embed_texts,
    generate_text,
)
from app.services.pdf_processing import PdfPage, chunk_pages
from app.services.rag import make_retrieved_chunks
from app.settings import Settings, get_settings

logger = logging.getLogger(__name__)

NodeStatus = Literal["pending", "running", "completed", "failed", "skipped"]
ExecutionStatus = Literal["completed", "failed"]


class PipelineNodeError(RuntimeError):
    pass


@dataclass(frozen=True)
class PipelineRunResult:
    status: ExecutionStatus
    input_data: dict[str, Any]
    output_data: dict[str, Any] | None
    trace: list[dict[str, Any]]
    error: str | None
    started_at: datetime
    completed_at: datetime
    duration_ms: int


class _NodeContext:
    def __init__(
        self,
        db: Session,
        settings: Settings,
    ) -> None:
        self.db = db
        self.settings = settings
        self._chroma_client: chromadb.ClientAPI | None = None
        self._gemini_client: genai.Client | None = None

    def chroma_collection(
        self,
        collection_name: str | None = None,
        distance_metric: Literal["cosine", "euclidean"] = "cosine",
    ) -> chromadb.Collection:
        if self._chroma_client is None:
            self._chroma_client = create_chroma_client(self.settings)
        return create_chroma_collection(
            self._chroma_client,
            self.settings,
            collection_name=collection_name,
            distance_metric=distance_metric,
        )

    def embed(
        self,
        texts: list[str],
        task: EmbeddingTask,
        model: str | None = None,
    ) -> list[list[float]]:
        return embed_texts(
            self.gemini_client(),
            texts,
            task=task,
            settings=self.settings,
            model=model,
        )

    def gemini_client(self) -> genai.Client:
        if self._gemini_client is None:
            self._gemini_client = create_gemini_client(self.settings)
        return self._gemini_client

    def close(self) -> None:
        if self._gemini_client is not None:
            self._gemini_client.close()
        if self._chroma_client is not None:
            self._chroma_client.close()


def validate_executable_pipeline(pipeline: PipelineDefinition) -> list[str]:
    unsupported = [
        f"{node.id} ({node.type.value})"
        for node in pipeline.nodes
        if node.type not in EXECUTABLE_NODE_CONFIGS
    ]
    if unsupported:
        raise ValueError(
            "The executor does not support these node types yet: "
            + ", ".join(unsupported)
        )
    return [node.id for node in pipeline.execution_order()]


def run_pipeline(
    pipeline: PipelineDefinition,
    inputs: dict[str, Any],
    db: Session,
    settings: Settings | None = None,
    on_event: Callable[[dict[str, Any]], None] | None = None,
) -> PipelineRunResult:
    order = validate_executable_pipeline(pipeline)
    active_settings = settings or get_settings()
    context = _NodeContext(db, active_settings)
    outputs_by_node: dict[str, dict[str, Any]] = {}
    statuses: dict[str, NodeStatus] = {}
    trace: list[dict[str, Any]] = []
    nodes_by_id = {node.id: node for node in pipeline.nodes}
    parents: dict[str, list[str]] = {node.id: [] for node in pipeline.nodes}
    for edge in pipeline.edges:
        parents[edge.target].append(edge.source)

    started_at = datetime.now(timezone.utc)
    clock_started = time.monotonic()

    def record_event(event: dict[str, Any]) -> None:
        trace.append(event)
        if on_event is not None:
            on_event(event)

    for node in pipeline.execution_order():
        record_event(_node_trace(node, "pending", {}, None, None, 0, None, None))

    try:
        for node_id in order:
            node = nodes_by_id[node_id]
            dependency_failure = any(
                statuses.get(parent_id) != "completed"
                for parent_id in parents[node_id]
            )
            if dependency_failure:
                statuses[node_id] = "skipped"
                record_event(_skipped_trace(node, "A dependency did not complete."))
                continue

            elapsed = time.monotonic() - clock_started
            if elapsed >= pipeline.execution_settings.timeout_seconds:
                statuses[node_id] = "failed"
                record_event(
                    _failed_trace(
                        node,
                        {},
                        "Pipeline execution timed out before this node started.",
                    )
                )
                if pipeline.execution_settings.fail_fast:
                    _skip_remaining(order, node_id, nodes_by_id, statuses, record_event)
                    break
                continue

            node_inputs = dict(inputs)
            for parent_id in parents[node_id]:
                node_inputs.update(outputs_by_node[parent_id])

            node_started = datetime.now(timezone.utc)
            node_clock_started = time.monotonic()
            record_event(
                _node_trace(
                    node,
                    "running",
                    node_inputs,
                    None,
                    None,
                    0,
                    node_started,
                    None,
                )
            )
            try:
                node_output = _execute_node(node, node_inputs, context)
            except (
                MissingGeminiApiKeyError,
                GeminiServiceError,
                PipelineNodeError,
                chromadb.errors.ChromaError,
                SQLAlchemyError,
                OSError,
                ValueError,
            ) as exc:
                duration_ms = _elapsed_ms(node_clock_started)
                node_completed = datetime.now(timezone.utc)
                message = str(exc) or type(exc).__name__
                statuses[node_id] = "failed"
                record_event(
                    _node_trace(
                        node,
                        "failed",
                        node_inputs,
                        None,
                        message,
                        duration_ms,
                        node_started,
                        node_completed,
                    )
                )
                logger.warning("Pipeline node %s failed: %s", node_id, message)
                if pipeline.execution_settings.fail_fast:
                    _skip_remaining(order, node_id, nodes_by_id, statuses, record_event)
                    break
                continue

            if (
                time.monotonic() - clock_started
                >= pipeline.execution_settings.timeout_seconds
            ):
                node_completed = datetime.now(timezone.utc)
                duration_ms = _elapsed_ms(node_clock_started)
                timeout_error = "Pipeline execution exceeded timeoutSeconds."
                statuses[node_id] = "failed"
                record_event(
                    _node_trace(
                        node,
                        "failed",
                        node_inputs,
                        node_output,
                        timeout_error,
                        duration_ms,
                        node_started,
                        node_completed,
                    )
                )
                logger.warning("Pipeline node %s exceeded the execution timeout", node_id)
                if pipeline.execution_settings.fail_fast:
                    _skip_remaining(order, node_id, nodes_by_id, statuses, record_event)
                    break
                continue

            duration_ms = _elapsed_ms(node_clock_started)
            node_completed = datetime.now(timezone.utc)
            statuses[node_id] = "completed"
            outputs_by_node[node_id] = node_output
            record_event(
                _node_trace(
                    node,
                    "completed",
                    node_inputs,
                    node_output,
                    None,
                    duration_ms,
                    node_started,
                    node_completed,
                )
            )
    finally:
        context.close()

    completed_at = datetime.now(timezone.utc)
    failed = any(status == "failed" for status in statuses.values())
    final_output = _final_output(pipeline, outputs_by_node)
    errors = [
        f"{item['nodeId']}: {item['error']}"
        for item in trace
        if item["status"] == "failed"
    ]
    return PipelineRunResult(
        status="failed" if failed else "completed",
        input_data=_snapshot(inputs),
        output_data=_snapshot(final_output) if final_output is not None else None,
        trace=trace,
        error="; ".join(errors) or None,
        started_at=started_at,
        completed_at=completed_at,
        duration_ms=max(0, round((completed_at - started_at).total_seconds() * 1000)),
    )


def _execute_node(
    node: PipelineNode,
    inputs: dict[str, Any],
    context: _NodeContext,
) -> dict[str, Any]:
    node_type = node.type
    config = node.config
    if node_type == PipelineNodeType.DOCUMENT_LOADER:
        return _run_document_loader(config, inputs, context)
    if node_type == PipelineNodeType.TEXT_SPLITTER:
        return _run_text_splitter(config, inputs)
    if node_type == PipelineNodeType.EMBEDDING_GENERATOR:
        return _run_embedding_generator(config, inputs, context)
    if node_type == PipelineNodeType.VECTOR_DATABASE:
        return _run_vector_database(config, inputs, context)
    if node_type == PipelineNodeType.SEMANTIC_RETRIEVER:
        return _run_retriever(config, inputs, context)
    if node_type == PipelineNodeType.PROMPT_TEMPLATE:
        return _run_prompt_template(config, inputs)
    if node_type == PipelineNodeType.LLM:
        return _run_llm(config, inputs, context)
    if node_type == PipelineNodeType.CHAT_OUTPUT:
        return _run_chat_output(config, inputs)
    raise PipelineNodeError(f"Node type '{node_type.value}' is not executable.")


def _run_document_loader(
    config: dict[str, Any],
    inputs: dict[str, Any],
    context: _NodeContext,
) -> dict[str, Any]:
    documents = context.db.scalars(
        select(Document)
        .where(Document.status == "indexed")
        .order_by(Document.created_at.asc())
    ).all()
    requested_ids = _document_ids(config.get("fileIds"), inputs.get("documentIds"))
    if requested_ids:
        documents_by_id = {document.id: document for document in documents}
        missing_ids = sorted(set(requested_ids) - documents_by_id.keys())
        if missing_ids:
            raise PipelineNodeError(
                "These document IDs are not indexed: " + ", ".join(missing_ids)
            )
        documents = [documents_by_id[document_id] for document_id in requested_ids]
    if not documents:
        raise PipelineNodeError("No indexed PDFs were found in the knowledge base.")

    collection = context.chroma_collection()
    result = collection.get(
        where={"document_id": {"$in": [document.id for document in documents]}},
        include=["documents", "metadatas"],
    )
    ids = result.get("ids", [])
    texts = result.get("documents", [])
    metadatas = result.get("metadatas", [])
    if not (len(ids) == len(texts) == len(metadatas)):
        raise PipelineNodeError("ChromaDB returned incomplete document chunks.")

    loaded_chunks: list[dict[str, Any]] = []
    for chunk_id, text, metadata in zip(ids, texts, metadatas, strict=True):
        if text is None or metadata is None:
            raise PipelineNodeError("ChromaDB returned a chunk without source metadata.")
        try:
            loaded_chunks.append(
                {
                    "chunkId": chunk_id,
                    "documentId": str(metadata["document_id"]),
                    "filename": str(metadata["filename"]),
                    "pageNumber": int(metadata["page_number"]),
                    "text": text,
                }
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise PipelineNodeError(
                "ChromaDB returned incomplete source metadata."
            ) from exc
    if not loaded_chunks:
        raise PipelineNodeError("No indexed text chunks were found for these PDFs.")
    return {
        "documents": loaded_chunks,
        "documentCount": len(documents),
        "chunkCount": len(loaded_chunks),
        "source": config["source"],
    }


def _run_text_splitter(
    config: dict[str, Any],
    inputs: dict[str, Any],
) -> dict[str, Any]:
    source_documents = inputs.get("documents")
    if not isinstance(source_documents, list) or not source_documents:
        raise PipelineNodeError("Text Splitter requires documents from an upstream node.")

    split_documents: list[dict[str, Any]] = []
    for source in source_documents:
        if not isinstance(source, dict) or not isinstance(source.get("text"), str):
            raise PipelineNodeError("Text Splitter received an invalid document.")
        try:
            page_number = int(source["pageNumber"])
            document_id = str(source["documentId"])
            filename = str(source["filename"])
        except (KeyError, TypeError, ValueError) as exc:
            raise PipelineNodeError("A document is missing source metadata.") from exc

        chunks = chunk_pages(
            [PdfPage(page_number=page_number, text=source["text"])],
            chunk_size=int(config["chunkSize"]),
            chunk_overlap=int(config["chunkOverlap"]),
        )
        for chunk in chunks:
            split_documents.append(
                {
                    **source,
                    "chunkId": f"{document_id}:split:{len(split_documents)}",
                    "chunkIndex": len(split_documents),
                    "filename": filename,
                    "pageNumber": chunk.page_number,
                    "text": chunk.text,
                }
            )
    if not split_documents:
        raise PipelineNodeError("Text Splitter received no extractable text.")
    return {"documents": split_documents, "chunkCount": len(split_documents)}


def _run_embedding_generator(
    config: dict[str, Any],
    inputs: dict[str, Any],
    context: _NodeContext,
) -> dict[str, Any]:
    documents = _documents_from(inputs, "Embedding Generator")
    model = config["model"]
    embeddings = context.embed(
        [document["text"] for document in documents],
        task="RETRIEVAL_DOCUMENT",
        model=None if model == "default" else model,
    )
    if len(embeddings) != len(documents):
        raise PipelineNodeError("Gemini returned an incomplete embedding batch.")
    embedded_documents = [
        {**document, "embedding": embedding}
        for document, embedding in zip(documents, embeddings, strict=True)
    ]
    return {
        **_pass_through(inputs),
        "documents": embedded_documents,
        "embeddingCount": len(embeddings),
    }


def _run_vector_database(
    config: dict[str, Any],
    inputs: dict[str, Any],
    context: _NodeContext,
) -> dict[str, Any]:
    documents = _documents_from(inputs, "Vector Database")
    collection_name = config["collectionName"]
    distance_metric = config["distanceMetric"]
    collection = context.chroma_collection(collection_name, distance_metric)
    collection.upsert(
        ids=[document["chunkId"] for document in documents],
        embeddings=[document["embedding"] for document in documents],
        documents=[document["text"] for document in documents],
        metadatas=[
            {
                "document_id": str(document["documentId"]),
                "filename": str(document["filename"]),
                "page_number": int(document["pageNumber"]),
                "chunk_index": int(document["chunkIndex"]),
            }
            for document in documents
        ],
    )
    return {
        "collectionName": collection_name,
        "distanceMetric": distance_metric,
        "storedCount": len(documents),
    }


def _run_retriever(
    config: dict[str, Any],
    inputs: dict[str, Any],
    context: _NodeContext,
) -> dict[str, Any]:
    query = inputs.get("query") or inputs.get("question")
    if not isinstance(query, str) or not query.strip():
        raise PipelineNodeError("Retriever requires a non-empty query input.")

    collection_name = inputs.get("collectionName", context.settings.chroma_collection_name)
    distance_metric = inputs.get("distanceMetric", "cosine")
    if distance_metric not in ("cosine", "euclidean"):
        raise PipelineNodeError("Retriever received an unsupported distance metric.")
    query_embedding = context.embed([query], task="RETRIEVAL_QUERY")[0]
    collection = context.chroma_collection(collection_name, distance_metric)
    results = collection.query(
        query_embeddings=[query_embedding],
        n_results=config["topK"],
        include=["documents", "metadatas", "distances"],
    )
    retrieved = make_retrieved_chunks(results, distance_metric=distance_metric)
    eligible = [
        chunk
        for chunk in retrieved
        if chunk.similarity_score >= config["scoreThreshold"]
    ]
    chunks = [chunk.model_dump(by_alias=True) for chunk in eligible]
    context_text = "\n\n".join(
        f"[{chunk.source_id}] {chunk.text}" for chunk in eligible
    )
    return {
        "query": query,
        "question": query,
        "chunks": chunks,
        "context": context_text,
        "collectionName": collection_name,
        "distanceMetric": distance_metric,
        "grounded": bool(eligible),
    }


def _run_prompt_template(
    config: dict[str, Any],
    inputs: dict[str, Any],
) -> dict[str, Any]:
    template = config["template"]
    query = inputs.get("query") or inputs.get("question")
    context_text = inputs.get("context")
    if not isinstance(query, str) or not query.strip():
        raise PipelineNodeError("Prompt Template requires a question or query input.")
    if not isinstance(context_text, str):
        chunks = inputs.get("chunks", [])
        if not isinstance(chunks, list):
            raise PipelineNodeError("Prompt Template received invalid retrieved chunks.")
        context_text = "\n\n".join(
            str(chunk.get("text", ""))
            for chunk in chunks
            if isinstance(chunk, dict)
        )

    values = {**inputs, "context": context_text, "question": query, "query": query}

    def replace_variable(match: re.Match[str]) -> str:
        variable = match.group(1).strip()
        if variable not in values:
            raise PipelineNodeError(
                f"Prompt Template contains an unknown variable: {variable}"
            )
        value = values[variable]
        if isinstance(value, (dict, list)):
            raise PipelineNodeError(
                f"Prompt Template variable '{variable}' must be text."
            )
        return "" if value is None else str(value)

    prompt = re.sub(r"\{\{\s*([^{}]+?)\s*\}\}", replace_variable, template)
    return {
        **_pass_through(inputs),
        "prompt": prompt,
        "question": query,
        "query": query,
        "context": context_text,
    }


def _run_llm(
    config: dict[str, Any],
    inputs: dict[str, Any],
    context: _NodeContext,
) -> dict[str, Any]:
    if inputs.get("grounded") is False:
        return {
            **_pass_through(inputs),
            "text": FALLBACK_ANSWER,
            "answer": FALLBACK_ANSWER,
        }
    prompt = inputs.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        raise PipelineNodeError("LLM requires a prompt from an upstream node.")
    model = config["model"]
    text = generate_text(
        context.gemini_client(),
        prompt,
        model=context.settings.gemini_model if model == "default" else model,
        temperature=float(config["temperature"]),
    )
    return {
        **_pass_through(inputs),
        "text": text,
        "answer": text,
    }


def _run_chat_output(
    config: dict[str, Any],
    inputs: dict[str, Any],
) -> dict[str, Any]:
    answer = inputs.get("text") or inputs.get("answer")
    if not isinstance(answer, str) or not answer.strip():
        raise PipelineNodeError("Chat Output requires text from an upstream LLM node.")
    chunks = inputs.get("chunks", [])
    citations = []
    if isinstance(chunks, list):
        for chunk in chunks:
            required_keys = (
                "sourceId",
                "documentId",
                "filename",
                "pageNumber",
                "similarityScore",
                "text",
            )
            if isinstance(chunk, dict) and all(key in chunk for key in required_keys):
                citations.append(
                    {
                        key: chunk[key]
                        for key in required_keys
                    }
                )
    response = {
        "answer": answer.strip(),
        "responseFormat": config["responseFormat"],
        "grounded": bool(citations),
        "citations": citations,
    }
    return response


def _documents_from(inputs: dict[str, Any], node_name: str) -> list[dict[str, Any]]:
    documents = inputs.get("documents")
    if not isinstance(documents, list) or not documents:
        raise PipelineNodeError(f"{node_name} requires documents from an upstream node.")
    for document in documents:
        if not isinstance(document, dict) or not isinstance(document.get("text"), str):
            raise PipelineNodeError(f"{node_name} received invalid document data.")
    return documents


def _document_ids(file_ids: Any, input_ids: Any) -> list[str]:
    raw_ids = input_ids if input_ids is not None else file_ids
    if raw_ids is None or raw_ids == "":
        return []
    if isinstance(raw_ids, str):
        result = [value.strip() for value in raw_ids.split(",") if value.strip()]
    elif isinstance(raw_ids, list) and all(isinstance(value, str) for value in raw_ids):
        result = [value.strip() for value in raw_ids if value.strip()]
    else:
        raise PipelineNodeError("Document IDs must be a comma-separated string or string list.")
    if len(result) != len(set(result)):
        raise PipelineNodeError("Document IDs must not contain duplicates.")
    return result


def _pass_through(inputs: dict[str, Any]) -> dict[str, Any]:
    keys = (
        "query",
        "question",
        "chunks",
        "context",
        "collectionName",
        "distanceMetric",
        "grounded",
        "citations",
    )
    return {key: inputs[key] for key in keys if key in inputs}


def _final_output(
    pipeline: PipelineDefinition,
    outputs_by_node: dict[str, dict[str, Any]],
) -> dict[str, Any] | None:
    chat_outputs = [
        node.id
        for node in pipeline.execution_order()
        if node.type == PipelineNodeType.CHAT_OUTPUT and node.id in outputs_by_node
    ]
    if chat_outputs:
        return outputs_by_node[chat_outputs[-1]]
    source_ids = {edge.source for edge in pipeline.edges}
    terminal_nodes = [
        node.id
        for node in pipeline.execution_order()
        if node.id not in source_ids and node.id in outputs_by_node
    ]
    return outputs_by_node[terminal_nodes[-1]] if terminal_nodes else None


def _node_trace(
    node: PipelineNode,
    status: NodeStatus,
    node_input: dict[str, Any],
    node_output: dict[str, Any] | None,
    error: str | None,
    duration_ms: int,
    started_at: datetime | None,
    completed_at: datetime | None,
) -> dict[str, Any]:
    return {
        "nodeId": node.id,
        "nodeType": node.type.value,
        "status": status,
        "input": _snapshot(node_input),
        "output": _snapshot(node_output) if node_output is not None else None,
        "error": error,
        "durationMs": duration_ms,
        "startedAt": started_at.isoformat() if started_at is not None else None,
        "completedAt": completed_at.isoformat() if completed_at is not None else None,
    }


def _failed_trace(
    node: PipelineNode,
    node_input: dict[str, Any],
    error: str,
) -> dict[str, Any]:
    return _node_trace(
        node,
        "failed",
        node_input,
        None,
        error,
        0,
        None,
        datetime.now(timezone.utc),
    )


def _skipped_trace(node: PipelineNode, reason: str) -> dict[str, Any]:
    return _node_trace(
        node,
        "skipped",
        {},
        None,
        reason,
        0,
        None,
        datetime.now(timezone.utc),
    )


def _skip_remaining(
    order: list[str],
    failed_node_id: str,
    nodes_by_id: dict[str, PipelineNode],
    statuses: dict[str, NodeStatus],
    record_event: Callable[[dict[str, Any]], None],
) -> None:
    failed_index = order.index(failed_node_id)
    for node_id in order[failed_index + 1 :]:
        if node_id not in statuses:
            statuses[node_id] = "skipped"
            record_event(
                _skipped_trace(
                    nodes_by_id[node_id],
                    "Skipped because failFast is enabled and an earlier node failed.",
                )
            )


def _snapshot(value: Any, key: str | None = None) -> Any:
    if key == "embedding" and isinstance(value, list):
        return {"dimensions": len(value)}
    if key == "embeddings" and isinstance(value, list):
        dimensions = len(value[0]) if value and isinstance(value[0], list) else 0
        return {"count": len(value), "dimensions": dimensions}
    if isinstance(value, dict):
        return {str(item_key): _snapshot(item, str(item_key)) for item_key, item in value.items()}
    if isinstance(value, list):
        items = [_snapshot(item) for item in value[:20]]
        if len(value) > 20:
            return {"items": items, "total": len(value), "truncated": True}
        return items
    if isinstance(value, str):
        max_length = 20_000 if key == "prompt" else 4_000
        if len(value) > max_length:
            return value[:max_length] + "... [truncated]"
    return value


def _elapsed_ms(started: float) -> int:
    return max(0, round((time.monotonic() - started) * 1000))
