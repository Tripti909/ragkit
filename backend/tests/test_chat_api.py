import unittest
from collections.abc import Iterator
from unittest.mock import patch

import chromadb
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.database import get_db
from app.integrations import MissingGeminiApiKeyError
from app.routers.chat import router as chat_router
from app.services.gemini import GeminiServiceError
from app.settings import Settings


class FakeClient:
    def close(self) -> None:
        pass


class ChatApiFailureTests(unittest.TestCase):
    def setUp(self) -> None:
        app = FastAPI()
        app.include_router(chat_router, prefix="/api")
        app.dependency_overrides[get_db] = self._get_db
        self.client = TestClient(app)

    def tearDown(self) -> None:
        self.client.close()
        self.client.app.dependency_overrides.clear()

    def test_missing_gemini_key_returns_service_unavailable(self) -> None:
        settings = Settings(_env_file=None)
        with (
            patch("app.routers.chat.get_settings", return_value=settings),
            patch(
                "app.routers.chat.create_gemini_client",
                side_effect=MissingGeminiApiKeyError("GEMINI_API_KEY is required."),
            ),
        ):
            response = self.client.post(
                "/api/chat",
                json={"query": "How do I get started?"},
            )

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"], "GEMINI_API_KEY is required.")

    def test_gemini_generation_failure_returns_bad_gateway(self) -> None:
        settings = Settings(
            _env_file=None,
            gemini_api_key=SecretStr("test-key"),
        )
        with (
            patch("app.routers.chat.get_settings", return_value=settings),
            patch(
                "app.routers.chat.create_gemini_client",
                return_value=FakeClient(),
            ),
            patch(
                "app.routers.chat.create_chroma_client",
                return_value=FakeClient(),
            ),
            patch(
                "app.routers.chat.create_chroma_collection",
                return_value=_RelevantCollection(),
            ),
            patch(
                "app.services.rag.embed_texts",
                return_value=[[1.0, 0.0]],
            ),
            patch(
                "app.services.rag.generate_answer",
                side_effect=GeminiServiceError("provider unavailable"),
            ),
        ):
            response = self.client.post(
                "/api/chat",
                json={"query": "How do I get started?"},
            )

        self.assertEqual(response.status_code, 502)
        self.assertEqual(
            response.json()["detail"],
            "Gemini could not process the question.",
        )

    def test_vector_database_failure_returns_service_unavailable(self) -> None:
        settings = Settings(
            _env_file=None,
            gemini_api_key=SecretStr("test-key"),
        )
        with (
            patch("app.routers.chat.get_settings", return_value=settings),
            patch(
                "app.routers.chat.create_gemini_client",
                return_value=FakeClient(),
            ),
            patch(
                "app.routers.chat.create_chroma_client",
                side_effect=chromadb.errors.ChromaError("vector store unavailable"),
            ),
        ):
            response = self.client.post(
                "/api/chat",
                json={"query": "How do I get started?"},
            )

        self.assertEqual(response.status_code, 503)
        self.assertEqual(
            response.json()["detail"],
            "The vector database could not retrieve documents.",
        )

    @staticmethod
    def _get_db() -> Iterator[None]:
        yield None


class _RelevantCollection:
    def query(self, **_: object) -> dict[str, list]:
        return {
            "ids": [["document-1:0"]],
            "documents": [["The guide explains how to get started."]],
            "metadatas": [
                [
                    {
                        "document_id": "document-1",
                        "filename": "guide.pdf",
                        "page_number": 1,
                    }
                ]
            ],
            "distances": [[0.1]],
        }


if __name__ == "__main__":
    unittest.main()
