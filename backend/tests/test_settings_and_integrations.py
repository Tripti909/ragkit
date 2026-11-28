import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from pydantic import SecretStr

from app.integrations import (
    create_chroma_client,
    create_chroma_collection,
    create_gemini_client,
)
from app.settings import Settings


class SettingsAndIntegrationsTests(unittest.TestCase):
    def test_defaults_configure_local_storage_and_gemini_models(self) -> None:
        settings = Settings(_env_file=None)

        self.assertEqual(settings.database_url, "sqlite:///./data/ragkit.db")
        self.assertEqual(settings.gemini_model, "gemini-2.5-flash")
        self.assertEqual(settings.gemini_embedding_model, "gemini-embedding-001")
        self.assertIsNone(settings.gemini_api_key)

    def test_demo_auth_accepts_documented_render_environment_names(self) -> None:
        with patch.dict(
            os.environ,
            {
                "RAGKIT_DEMO_PASSWORD": "private-team-passphrase",
                "RAGKIT_DEMO_TOKEN_SECRET": "s" * 40,
            },
        ):
            settings = Settings(_env_file=None)

        self.assertIsNotNone(settings.demo_access_password)
        self.assertIsNotNone(settings.demo_token_secret)
        self.assertEqual(settings.demo_access_password.get_secret_value(), "private-team-passphrase")
        self.assertEqual(settings.demo_token_secret.get_secret_value(), "s" * 40)

    def test_gemini_client_requires_api_key(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "GEMINI_API_KEY is required"):
            create_gemini_client(Settings(_env_file=None))

    def test_gemini_client_builds_with_configured_api_key(self) -> None:
        settings = Settings(
            _env_file=None,
            gemini_api_key=SecretStr("test-key"),
        )

        self.assertIsNotNone(create_gemini_client(settings))

    def test_chroma_collection_uses_persistent_configured_directory(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            persist_directory = Path(temporary_directory) / "chroma"
            settings = Settings(
                _env_file=None,
                chroma_persist_directory=persist_directory,
                chroma_collection_name="test_documents",
                gemini_api_key=SecretStr("test-key"),
            )

            client = create_chroma_client(settings)
            try:
                collection = create_chroma_collection(client, settings)

                self.assertEqual(collection.name, "test_documents")
                self.assertTrue(persist_directory.is_dir())
            finally:
                client.close()


if __name__ == "__main__":
    unittest.main()
