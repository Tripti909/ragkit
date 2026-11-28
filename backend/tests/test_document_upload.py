import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

import pymupdf
from fastapi import HTTPException, UploadFile
from pydantic import SecretStr
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session

from app.database import create_database_engine, init_db
from app.integrations import create_chroma_client, create_chroma_collection
from app.models import Document, Project, SHARED_DEMO_PROJECT_ID
from app.routers.documents import (
    _embedding_failure_detail,
    delete_document,
    list_documents,
    reindex_document,
    upload_document,
)
from app.settings import Settings
from app.schemas.rag import FALLBACK_ANSWER, GroundedAnswerDraft
from app.services.gemini import GeminiServiceError
from app.services.rag import answer_question


class FakeGeminiClient:
    def close(self) -> None:
        pass


class FakeChromaCollection:
    def __init__(self) -> None:
        self.added: dict[str, object] = {}
        self.stored: dict[str, dict[str, object]] = {}
        self.deleted: list[str] = []
        self.deleted_where: list[dict[str, str]] = []

    def add(self, **values: object) -> None:
        self.added = values
        self._store(values)

    def get(
        self,
        where: dict[str, str],
        include: list[str],
    ) -> dict[str, list[str]]:
        return {
            "ids": [
                chunk_id
                for chunk_id, value in self.stored.items()
                if value["metadata"].get("document_id") == where["document_id"]
            ]
        }

    def upsert(self, **values: object) -> None:
        self._store(values)

    def delete(
        self,
        ids: list[str] | None = None,
        where: dict[str, str] | None = None,
    ) -> None:
        if ids is not None:
            self.deleted.extend(ids)
            for chunk_id in ids:
                self.stored.pop(chunk_id, None)
        if where is not None:
            self.deleted_where.append(where)
            matching_ids = [
                chunk_id
                for chunk_id, value in self.stored.items()
                if value["metadata"].get("document_id") == where["document_id"]
            ]
            self.deleted.extend(matching_ids)
            for chunk_id in matching_ids:
                self.stored.pop(chunk_id, None)

    def _store(self, values: dict[str, object]) -> None:
        ids = values.get("ids", [])
        metadatas = values.get("metadatas", [])
        for chunk_id, metadata in zip(ids, metadatas, strict=True):
            self.stored[chunk_id] = {"metadata": metadata}


class FakeChromaClient:
    def close(self) -> None:
        pass


class DocumentUploadTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_directory = tempfile.TemporaryDirectory()
        root = Path(self.temp_directory.name)
        database_url = URL.create(
            "sqlite+pysqlite",
            database=str(root / "ragkit.db"),
        )
        self.engine = create_database_engine(str(database_url))
        init_db(self.engine)
        self.db = Session(self.engine)
        self.settings = Settings(
            _env_file=None,
            gemini_api_key=SecretStr("test-key"),
            upload_directory=root / "uploads",
            chunk_size_chars=100,
            chunk_overlap_chars=10,
            chroma_persist_directory=root / "chroma",
            chroma_collection_name="upload_test_documents",
        )
        self.collection = FakeChromaCollection()

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()
        self.temp_directory.cleanup()

    def test_upload_indexes_chunks_and_persists_document_metadata(self) -> None:
        upload = UploadFile(
            filename="manual.pdf",
            file=BytesIO(self._make_pdf("RagKit stores document chunks.")),
        )

        with (
            patch("app.routers.documents.get_settings", return_value=self.settings),
            patch(
                "app.routers.documents.create_gemini_client",
                return_value=FakeGeminiClient(),
            ),
            patch(
                "app.routers.documents.embed_texts",
                side_effect=lambda _client, texts, **_kwargs: [
                    [float(index), 0.1] for index, _ in enumerate(texts)
                ],
            ),
            patch(
                "app.routers.documents.create_chroma_client",
                return_value=FakeChromaClient(),
            ),
            patch(
                "app.routers.documents.create_chroma_collection",
                return_value=self.collection,
            ),
        ):
            response = upload_document(upload, self.db, None)

        self.assertEqual(response.filename, "manual.pdf")
        self.assertEqual(response.status, "indexed")
        self.assertEqual(response.project_id, SHARED_DEMO_PROJECT_ID)
        self.assertEqual(response.page_count, 1)
        self.assertEqual(response.chunk_count, 1)
        self.assertEqual(response.metadata["chunk_count"], 1)
        self.assertEqual(len(self.collection.added["ids"]), 1)
        self.assertTrue((self.settings.upload_directory / f"{response.id}.pdf").is_file())
        self.assertEqual(list_documents(self.db, None)[0].id, response.id)
        self.assertIsNotNone(self.db.get(Document, response.id))

    def test_upload_associates_document_with_project(self) -> None:
        project = Project(name="Hackathon")
        self.db.add(project)
        self.db.commit()
        upload = UploadFile(
            filename="manual.pdf",
            file=BytesIO(self._make_pdf("RagKit stores document chunks.")),
        )

        with (
            patch("app.routers.documents.get_settings", return_value=self.settings),
            patch(
                "app.routers.documents.create_gemini_client",
                return_value=FakeGeminiClient(),
            ),
            patch(
                "app.routers.documents.embed_texts",
                side_effect=lambda _client, texts, **_kwargs: [
                    [float(index), 0.1] for index, _ in enumerate(texts)
                ],
            ),
            patch(
                "app.routers.documents.create_chroma_client",
                return_value=FakeChromaClient(),
            ),
            patch(
                "app.routers.documents.create_chroma_collection",
                return_value=self.collection,
            ),
        ):
            response = upload_document(upload, self.db, project.id)

        self.assertEqual(response.project_id, project.id)
        self.assertEqual(list_documents(self.db, project.id)[0].id, response.id)
        self.assertEqual(list_documents(self.db, "another-project"), [])

    def test_pdf_upload_indexes_into_chroma_and_retrieves_with_citation(self) -> None:
        upload = UploadFile(
            filename="manual.pdf",
            file=BytesIO(self._make_pdf("RagKit setup requires a configured API key.")),
        )

        with (
            patch("app.routers.documents.get_settings", return_value=self.settings),
            patch(
                "app.routers.documents.create_gemini_client",
                return_value=FakeGeminiClient(),
            ),
            patch(
                "app.routers.documents.embed_texts",
                return_value=[[1.0, 0.0]],
            ) as embed_documents,
        ):
            uploaded = upload_document(upload, self.db, None)

        embed_documents.assert_called_once()
        self.assertEqual(uploaded.status, "indexed")
        self.assertEqual(uploaded.page_count, 1)
        self.assertEqual(uploaded.chunk_count, 1)
        self.assertTrue(
            (self.settings.upload_directory / f"{uploaded.id}.pdf").is_file()
        )

        chroma_client = create_chroma_client(self.settings)
        try:
            collection = create_chroma_collection(chroma_client, self.settings)
            with (
                patch(
                    "app.services.rag.embed_texts",
                    return_value=[[1.0, 0.0]],
                ),
                patch(
                    "app.services.rag.generate_answer",
                    return_value=GroundedAnswerDraft(
                        supported=True,
                        answer="Configure the API key.",
                        citation_ids=["S1"],
                    ),
                ),
            ):
                response = answer_question(
                    "How is setup configured?",
                    collection,
                    object(),
                    settings=self.settings,
                )
            self.assertTrue(response.grounded)
            self.assertEqual(response.answer, "Configure the API key.")
            self.assertEqual(response.citations[0].filename, "manual.pdf")
            self.assertEqual(response.citations[0].page_number, 1)

            with (
                patch(
                    "app.services.rag.embed_texts",
                    return_value=[[0.0, 1.0]],
                ),
                patch("app.services.rag.generate_answer") as generate_answer,
            ):
                unsupported = answer_question(
                    "What is the unrelated subject?",
                    collection,
                    object(),
                    settings=self.settings,
                )
            self.assertFalse(unsupported.grounded)
            self.assertEqual(unsupported.answer, FALLBACK_ANSWER)
            self.assertEqual(unsupported.citations, [])
            generate_answer.assert_not_called()
        finally:
            chroma_client.close()

    def test_reindex_updates_vectors_counts_and_metadata(self) -> None:
        document_id = "44332325-3757-432e-9fd8-411a26dd42d7"
        self.settings.upload_directory.mkdir(parents=True, exist_ok=True)
        storage_path = self.settings.upload_directory / f"{document_id}.pdf"
        storage_path.write_bytes(self._make_pdf(" ".join(["RagKit content"] * 100)))
        document = Document(
            id=document_id,
            filename="manual.pdf",
            storage_path=str(storage_path),
            content_type="application/pdf",
            size_bytes=1,
            status="failed",
            page_count=None,
            chunk_count=0,
            document_metadata={"tag": "keep"},
        )
        self.db.add(document)
        self.db.commit()
        self.collection.stored[f"{document_id}:99"] = {
            "metadata": {"document_id": document_id}
        }

        with (
            patch("app.routers.documents.get_settings", return_value=self.settings),
            patch(
                "app.routers.documents.create_gemini_client",
                return_value=FakeGeminiClient(),
            ),
            patch(
                "app.routers.documents.embed_texts",
                side_effect=lambda _client, texts, **_kwargs: [
                    [float(index), 0.1] for index, _ in enumerate(texts)
                ],
            ),
            patch(
                "app.routers.documents.create_chroma_client",
                return_value=FakeChromaClient(),
            ),
            patch(
                "app.routers.documents.create_chroma_collection",
                return_value=self.collection,
            ),
        ):
            response = reindex_document(document_id, self.db)

        self.assertEqual(response.status, "indexed")
        self.assertGreater(response.chunk_count, 1)
        self.assertEqual(response.metadata["tag"], "keep")
        self.assertEqual(response.metadata["chunk_count"], response.chunk_count)
        self.assertEqual(self.collection.deleted, [f"{document_id}:99"])
        self.assertEqual(self.db.get(Document, document_id).chunk_count, response.chunk_count)

    def test_delete_removes_document_vectors_and_pdf_idempotently(self) -> None:
        document_id = "8d3d9db3-8853-4916-8c83-06b9e8d5f86f"
        self.settings.upload_directory.mkdir(parents=True, exist_ok=True)
        storage_path = self.settings.upload_directory / f"{document_id}.pdf"
        storage_path.write_bytes(self._make_pdf("RagKit document."))
        self.db.add(
            Document(
                id=document_id,
                filename="manual.pdf",
                storage_path=str(storage_path),
                content_type="application/pdf",
                size_bytes=100,
                status="indexed",
                page_count=1,
                chunk_count=1,
            )
        )
        self.db.commit()
        self.collection.stored["chunk-1"] = {
            "metadata": {"document_id": document_id}
        }

        with (
            patch("app.routers.documents.get_settings", return_value=self.settings),
            patch(
                "app.routers.documents.create_chroma_client",
                return_value=FakeChromaClient(),
            ),
            patch(
                "app.routers.documents.create_chroma_collection",
                return_value=self.collection,
            ),
        ):
            response = delete_document(document_id, self.db)
            retry_response = delete_document(document_id, self.db)

        self.assertEqual(response.status_code, 204)
        self.assertEqual(retry_response.status_code, 204)
        self.assertIsNone(self.db.get(Document, document_id))
        self.assertFalse(storage_path.exists())
        self.assertEqual(self.collection.deleted_where, [{"document_id": document_id}] * 2)

    def test_rejects_non_pdf_before_calling_external_services(self) -> None:
        upload = UploadFile(filename="notes.txt", file=BytesIO(b"not a pdf"))

        with (
            patch("app.routers.documents.get_settings", return_value=self.settings),
            self.assertRaises(HTTPException) as raised,
        ):
            upload_document(upload, self.db, None)

        self.assertEqual(raised.exception.status_code, 415)

    def test_embedding_failures_explain_access_and_quota_errors(self) -> None:
        class ProviderError(RuntimeError):
            def __init__(self, code: int) -> None:
                super().__init__("provider response")
                self.code = code

        access_error = GeminiServiceError("embedding failed")
        access_error.__cause__ = ProviderError(403)
        quota_error = GeminiServiceError("embedding failed")
        quota_error.__cause__ = ProviderError(429)

        self.assertIn("API key", _embedding_failure_detail(access_error))
        self.assertIn("quota or rate limit", _embedding_failure_detail(quota_error))

    @staticmethod
    def _make_pdf(text: str) -> bytes:
        document = pymupdf.open()
        page = document.new_page()
        page.insert_textbox((72, 72, 540, 720), text)
        pdf_bytes = document.tobytes()
        document.close()
        return pdf_bytes


if __name__ == "__main__":
    unittest.main()
