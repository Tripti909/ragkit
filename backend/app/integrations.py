import chromadb
from google import genai

from app.settings import Settings, get_settings


class MissingGeminiApiKeyError(RuntimeError):
    pass


def create_gemini_client(settings: Settings | None = None) -> genai.Client:
    active_settings = settings or get_settings()
    if active_settings.gemini_api_key is None:
        raise MissingGeminiApiKeyError(
            "GEMINI_API_KEY is required before using Gemini services. "
            "Set it in backend/.env or the process environment."
        )

    return genai.Client(
        api_key=active_settings.gemini_api_key.get_secret_value()
    )


def create_chroma_client(settings: Settings | None = None) -> chromadb.ClientAPI:
    active_settings = settings or get_settings()
    persist_directory = active_settings.chroma_persist_directory
    persist_directory.mkdir(parents=True, exist_ok=True)
    return chromadb.PersistentClient(path=str(persist_directory))


def create_chroma_collection(
    client: chromadb.ClientAPI,
    settings: Settings | None = None,
) -> chromadb.Collection:
    active_settings = settings or get_settings()
    return client.get_or_create_collection(
        name=active_settings.chroma_collection_name,
        metadata={"hnsw:space": "cosine"},
        embedding_function=None,
    )
