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
from app.models import Document
from app.routers.documents import list_documents, upload_document
from app.settings import Settings


class FakeGeminiClient:
    def close(self) -> None:
        pass


class FakeChromaCollection:
    def __init__(self) -> None:
        self.added: dict[str, object] = {}
        self.deleted: list[str] = []

    def add(self, **values: object) -> None:
        self.added = values

    def delete(self, ids: list[str]) -> None:
        self.deleted = ids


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
            response = upload_document(upload, self.db)

        self.assertEqual(response.filename, "manual.pdf")
        self.assertEqual(response.status, "indexed")
        self.assertEqual(response.page_count, 1)
        self.assertEqual(response.chunk_count, 1)
        self.assertEqual(len(self.collection.added["ids"]), 1)
        self.assertTrue((self.settings.upload_directory / f"{response.id}.pdf").is_file())
        self.assertEqual(list_documents(self.db)[0].id, response.id)
        self.assertIsNotNone(self.db.get(Document, response.id))

    def test_rejects_non_pdf_before_calling_external_services(self) -> None:
        upload = UploadFile(filename="notes.txt", file=BytesIO(b"not a pdf"))

        with (
            patch("app.routers.documents.get_settings", return_value=self.settings),
            self.assertRaises(HTTPException) as raised,
        ):
            upload_document(upload, self.db)

        self.assertEqual(raised.exception.status_code, 415)

    @staticmethod
    def _make_pdf(text: str) -> bytes:
        document = pymupdf.open()
        page = document.new_page()
        page.insert_text((72, 72), text)
        pdf_bytes = document.tobytes()
        document.close()
        return pdf_bytes


if __name__ == "__main__":
    unittest.main()
