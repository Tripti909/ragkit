import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session

from app.database import create_database_engine, init_db
from app.models import (
    Document,
    Execution,
    Pipeline,
    Project,
    SHARED_DEMO_PROJECT_ID,
)
from app.routers.pipelines import (
    delete_pipeline,
    get_execution,
    run_saved_pipeline,
    save_pipeline,
)
from app.routers.pipelines import _stream_execution_events
from app.schemas.execution import PipelineRunRequest
from app.schemas.pipeline import (
    PipelineDefinition,
    PipelineEdge,
    PipelineNode,
    PipelineNodeType,
    PipelinePosition,
)
from app.services.pipeline_executor import run_pipeline
from app.settings import Settings


class FakeCollection:
    def __init__(self, distance: float = 0.1) -> None:
        self.distance = distance
        self.stored: dict[str, dict[str, object]] = {}

    def get(self, **_: object) -> dict[str, list]:
        return {
            "ids": ["document-1:0"],
            "documents": ["RagKit keeps documents in a searchable store."],
            "metadatas": [
                {
                    "document_id": "document-1",
                    "filename": "guide.pdf",
                    "page_number": 1,
                }
            ],
        }

    def upsert(
        self,
        ids: list[str],
        embeddings: list[list[float]],
        documents: list[str],
        metadatas: list[dict[str, object]],
    ) -> None:
        for values in zip(ids, embeddings, documents, metadatas, strict=True):
            chunk_id, embedding, text, metadata = values
            self.stored[chunk_id] = {
                "embedding": embedding,
                "text": text,
                "metadata": metadata,
            }

    def query(self, **_: object) -> dict[str, list]:
        if self.stored:
            chunk_id, chunk = next(iter(self.stored.items()))
            return {
                "ids": [[chunk_id]],
                "documents": [[chunk["text"]]],
                "metadatas": [[chunk["metadata"]]],
                "distances": [[self.distance]],
            }
        return {"ids": [[]], "documents": [[]], "metadatas": [[]], "distances": [[]]}


class FakeChromaClient:
    def close(self) -> None:
        pass


class FakeGeminiClient:
    def close(self) -> None:
        pass


class PipelineExecutorTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_directory = tempfile.TemporaryDirectory()
        database_url = URL.create(
            "sqlite+pysqlite",
            database=str(Path(self.temp_directory.name) / "ragkit.db"),
        )
        self.engine = create_database_engine(str(database_url))
        init_db(self.engine)
        self.db = Session(self.engine)
        self.settings = Settings(_env_file=None)
        self.collection = FakeCollection()

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()
        self.temp_directory.cleanup()

    def test_project_pipeline_link_and_safe_deletion(self) -> None:
        project = Project(name="Hackathon")
        self.db.add(project)
        self.db.commit()
        pipeline = _full_pipeline()
        pipeline.project_id = project.id
        save_pipeline(pipeline, self.db)

        stored_pipeline = self.db.get(Pipeline, pipeline.id)
        self.assertEqual(stored_pipeline.project_id, project.id)
        self.assertEqual(stored_pipeline.definition["projectId"], project.id)

        updated_definition = _full_pipeline()
        save_pipeline(updated_definition, self.db)
        self.assertEqual(
            self.db.get(Pipeline, pipeline.id).project_id,
            project.id,
        )

        execution = Execution(
            pipeline_id=pipeline.id,
            status="pending",
            input_data={},
            trace=[],
        )
        self.db.add(execution)
        self.db.commit()
        execution_id = execution.id
        with self.assertRaises(HTTPException) as raised:
            delete_pipeline(pipeline.id, self.db)
        self.assertEqual(raised.exception.status_code, 409)

        execution.status = "completed"
        self.db.commit()
        response = delete_pipeline(pipeline.id, self.db)

        self.assertEqual(response.status_code, 204)
        self.assertIsNone(self.db.get(Pipeline, pipeline.id))
        self.assertIsNone(self.db.get(Execution, execution_id))

    def test_new_pipeline_without_project_uses_shared_demo_project(self) -> None:
        pipeline = _full_pipeline()

        response = save_pipeline(pipeline, self.db)

        stored_pipeline = self.db.get(Pipeline, pipeline.id)
        self.assertEqual(response.project_id, SHARED_DEMO_PROJECT_ID)
        self.assertEqual(stored_pipeline.project_id, SHARED_DEMO_PROJECT_ID)

    def test_runs_eight_node_pipeline_and_persists_trace_and_outputs(self) -> None:
        self.db.add(
            Document(
                id="document-1",
                filename="guide.pdf",
                storage_path="guide.pdf",
                content_type="application/pdf",
                size_bytes=100,
                status="indexed",
                page_count=1,
                chunk_count=1,
            )
        )
        self.db.commit()
        pipeline = _full_pipeline()
        save_pipeline(pipeline, self.db)

        with (
            patch(
                "app.services.pipeline_executor.create_chroma_client",
                return_value=FakeChromaClient(),
            ),
            patch(
                "app.services.pipeline_executor.create_chroma_collection",
                return_value=self.collection,
            ),
            patch(
                "app.services.pipeline_executor.create_gemini_client",
                return_value=FakeGeminiClient(),
            ),
            patch(
                "app.services.pipeline_executor.embed_texts",
                side_effect=lambda _client, texts, **_kwargs: [
                    [0.1, 0.2] for _ in texts
                ],
            ),
            patch(
                "app.services.pipeline_executor.generate_text",
                return_value="The guide says documents are searchable.",
            ) as generate_text,
            patch(
                "app.routers.pipelines.get_settings",
                return_value=self.settings,
            ),
        ):
            result = run_saved_pipeline(
                pipeline.id,
                PipelineRunRequest(inputs={"query": "How are documents stored?"}),
                self.db,
            )

        self.assertEqual(result.status, "completed")
        self.assertEqual(result.output_data["answer"], "The guide says documents are searchable.")
        self.assertEqual(len(result.output_data["citations"]), 1)
        self.assertEqual(
            len([node for node in result.trace if node.status == "completed"]),
            8,
        )
        self.assertEqual(
            [
                node.node_id
                for node in result.trace
                if node.status == "completed"
            ],
            [
                "loader",
                "splitter",
                "embedder",
                "vector_db",
                "retriever",
                "prompt",
                "llm",
                "output",
            ],
        )
        generate_text.assert_called_once()

        stored = get_execution(result.id, self.db)
        self.assertEqual(stored.output_data["answer"], result.output_data["answer"])
        retriever_output = next(
            event.output
            for event in stored.trace
            if event.node_id == "retriever" and event.status == "completed"
        )
        self.assertEqual(retriever_output["chunks"][0]["filename"], "guide.pdf")

    def test_returns_grounded_fallback_when_retrieval_has_no_eligible_chunks(self) -> None:
        self.db.add(
            Document(
                id="document-1",
                filename="guide.pdf",
                storage_path="guide.pdf",
                content_type="application/pdf",
                size_bytes=100,
                status="indexed",
                page_count=1,
                chunk_count=1,
            )
        )
        self.db.commit()
        pipeline = _full_pipeline()
        self.collection.distance = 0.9

        with (
            patch(
                "app.services.pipeline_executor.create_chroma_client",
                return_value=FakeChromaClient(),
            ),
            patch(
                "app.services.pipeline_executor.create_chroma_collection",
                return_value=self.collection,
            ),
            patch(
                "app.services.pipeline_executor.embed_texts",
                side_effect=lambda _client, texts, **_kwargs: [
                    [0.1, 0.2] for _ in texts
                ],
            ),
            patch(
                "app.services.pipeline_executor.create_gemini_client",
                return_value=FakeGeminiClient(),
            ),
            patch("app.services.pipeline_executor.generate_text") as generate_text,
        ):
            result = run_pipeline(
                pipeline,
                {"query": "What is in this guide?"},
                self.db,
                settings=self.settings,
            )

        self.assertEqual(result.status, "completed")
        self.assertFalse(result.output_data["grounded"])
        self.assertEqual(result.output_data["citations"], [])
        self.assertIn("couldn't find enough information", result.output_data["answer"])
        generate_text.assert_not_called()

    def test_persists_failed_node_and_skips_its_dependents(self) -> None:
        pipeline = _full_pipeline()
        save_pipeline(pipeline, self.db)

        with patch(
            "app.routers.pipelines.get_settings",
            return_value=self.settings,
        ):
            result = run_saved_pipeline(
                pipeline.id,
                PipelineRunRequest(inputs={"query": "What is in this guide?"}),
                self.db,
            )

        self.assertEqual(result.status, "failed")
        loader_events = [
            node.status for node in result.trace if node.node_id == "loader"
        ]
        self.assertEqual(loader_events, ["pending", "running", "failed"])
        self.assertTrue(
            all(
                node.status in ("pending", "skipped")
                for node in result.trace
                if node.node_id != "loader"
            )
        )
        self.assertIn("No indexed PDFs", result.error)
        stored = get_execution(result.id, self.db)
        self.assertEqual(stored.status, "failed")

    def test_streams_running_node_events_and_persists_them(self) -> None:
        self.db.add(
            Document(
                id="document-1",
                filename="guide.pdf",
                storage_path="guide.pdf",
                content_type="application/pdf",
                size_bytes=100,
                status="indexed",
                page_count=1,
                chunk_count=1,
            )
        )
        self.db.commit()
        pipeline = _full_pipeline()
        save_pipeline(pipeline, self.db)
        execution = Execution(
            pipeline_id=pipeline.id,
            status="pending",
            input_data={"query": "How are documents stored?"},
            trace=[],
        )
        self.db.add(execution)
        self.db.commit()
        self.db.refresh(execution)

        with (
            patch(
                "app.routers.pipelines.SessionLocal",
                side_effect=lambda: Session(self.engine),
            ),
            patch(
                "app.routers.pipelines.get_settings",
                return_value=self.settings,
            ),
            patch(
                "app.services.pipeline_executor.create_chroma_client",
                return_value=FakeChromaClient(),
            ),
            patch(
                "app.services.pipeline_executor.create_chroma_collection",
                return_value=self.collection,
            ),
            patch(
                "app.services.pipeline_executor.create_gemini_client",
                return_value=FakeGeminiClient(),
            ),
            patch(
                "app.services.pipeline_executor.embed_texts",
                side_effect=lambda _client, texts, **_kwargs: [
                    [0.1, 0.2] for _ in texts
                ],
            ),
            patch(
                "app.services.pipeline_executor.generate_text",
                return_value="The guide says documents are searchable.",
            ),
        ):
            messages = list(
                _stream_execution_events(
                    execution.id,
                    pipeline,
                    {"query": "How are documents stored?"},
                )
            )

        events = [
            message.splitlines()[0].removeprefix("event: ")
            for message in messages
        ]
        node_payloads = [
            json.loads(message.splitlines()[1].removeprefix("data: "))
            for message, event in zip(messages, events, strict=True)
            if event == "node"
        ]
        self.assertEqual(events[0], "execution")
        self.assertIn("complete", events)
        self.assertEqual(
            {event["status"] for event in node_payloads},
            {"pending", "running", "completed"},
        )

        self.db.expire_all()
        stored = self.db.get(Execution, execution.id)
        self.assertEqual(stored.status, "completed")
        self.assertTrue(
            any(event["status"] == "running" for event in stored.trace)
        )


def _full_pipeline() -> PipelineDefinition:
    node_types = [
        ("loader", PipelineNodeType.DOCUMENT_LOADER),
        ("splitter", PipelineNodeType.TEXT_SPLITTER),
        ("embedder", PipelineNodeType.EMBEDDING_GENERATOR),
        ("vector_db", PipelineNodeType.VECTOR_DATABASE),
        ("retriever", PipelineNodeType.SEMANTIC_RETRIEVER),
        ("prompt", PipelineNodeType.PROMPT_TEMPLATE),
        ("llm", PipelineNodeType.LLM),
        ("output", PipelineNodeType.CHAT_OUTPUT),
    ]
    nodes = [
        PipelineNode(
            id=node_id,
            type=node_type,
            position=PipelinePosition(x=index * 100, y=0),
        )
        for index, (node_id, node_type) in enumerate(reversed(node_types))
    ]
    nodes_by_id = {node.id: node for node in nodes}
    nodes_by_id["vector_db"].config = {
        "collectionName": "test-collection",
        "distanceMetric": "cosine",
    }
    nodes_by_id["retriever"].config = {"topK": 5, "scoreThreshold": 0.65}
    edges = [
        PipelineEdge(id=f"edge-{index}", source=source, target=target)
        for index, (source, target) in enumerate(
            zip(
                [node_id for node_id, _ in node_types],
                [node_id for node_id, _ in node_types][1:],
            )
        )
    ]
    return PipelineDefinition(
        id="full-rag-pipeline",
        name="Full RAG Pipeline",
        nodes=nodes,
        edges=edges,
    )


if __name__ == "__main__":
    unittest.main()
