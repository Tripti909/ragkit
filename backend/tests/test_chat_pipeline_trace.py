import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException

from app.routers.chat import chat, stream_chat
from app.schemas.execution import ExecutionResponse, PipelineNodeTrace
from app.schemas.rag import ChatRequest


class ChatPipelineTraceTests(unittest.TestCase):
    def test_chat_response_includes_saved_pipeline_trace_and_retrieval_sources(self) -> None:
        chunk = {
            "sourceId": "S1",
            "chunkId": "document-1:0",
            "documentId": "document-1",
            "filename": "guide.pdf",
            "pageNumber": 1,
            "rank": 1,
            "similarityScore": 0.9,
            "text": "The guide covers setup.",
        }
        execution = ExecutionResponse(
            id="execution-1",
            pipeline_id="pipeline-1",
            status="completed",
            output_data={
                "answer": "Follow the setup guide.",
                "grounded": True,
                "citations": [
                    {
                        "sourceId": "S1",
                        "documentId": "document-1",
                        "filename": "guide.pdf",
                        "pageNumber": 1,
                        "similarityScore": 0.9,
                        "text": "The guide covers setup.",
                    }
                ],
            },
            trace=[
                PipelineNodeTrace(
                    node_id="retriever",
                    node_type="semantic_retriever",
                    status="completed",
                    duration_ms=11,
                    output={"chunks": [chunk]},
                ),
                PipelineNodeTrace(
                    node_id="prompt",
                    node_type="prompt_template",
                    status="completed",
                    duration_ms=2,
                    output={"prompt": "Context:\nThe guide covers setup."},
                ),
                PipelineNodeTrace(
                    node_id="llm",
                    node_type="llm",
                    status="completed",
                    duration_ms=32,
                ),
            ],
        )

        with patch(
            "app.routers.chat.run_saved_pipeline",
            return_value=execution,
        ) as run_pipeline:
            response = chat(
                ChatRequest(
                    query="How do I set it up?",
                    pipeline_id="pipeline-1",
                ),
                Mock(),
            )

        self.assertEqual(response.answer, "Follow the setup guide.")
        self.assertTrue(response.grounded)
        self.assertEqual(response.citations[0].page_number, 1)
        self.assertEqual(response.retrieved_chunks[0].source_id, "S1")
        self.assertEqual(response.execution.id, "execution-1")
        self.assertEqual(response.prompt, "Context:\nThe guide covers setup.")
        self.assertEqual(response.timings.retrieval_ms, 11)
        self.assertEqual(response.timings.prompt_construction_ms, 2)
        self.assertEqual(response.timings.generation_ms, 32)
        self.assertTrue(response.grounding_checks.citations_valid)
        run_pipeline.assert_called_once()

    def test_streaming_chat_requires_a_pipeline_id(self) -> None:
        with self.assertRaises(HTTPException) as raised:
            stream_chat(ChatRequest(query="question"), Mock())
        self.assertEqual(raised.exception.status_code, 422)


if __name__ == "__main__":
    unittest.main()
