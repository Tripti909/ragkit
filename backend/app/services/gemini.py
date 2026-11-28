from typing import Literal

from google import genai
from google.genai import errors, types
from pydantic import ValidationError

from app.schemas.rag import GroundedAnswerDraft
from app.settings import Settings, get_settings

EmbeddingTask = Literal["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"]


class GeminiServiceError(RuntimeError):
    pass


def embed_texts(
    client: genai.Client,
    texts: list[str],
    task: EmbeddingTask,
    settings: Settings | None = None,
    model: str | None = None,
) -> list[list[float]]:
    active_settings = settings or get_settings()
    embeddings: list[list[float]] = []

    for start in range(0, len(texts), active_settings.embedding_batch_size):
        batch = texts[start : start + active_settings.embedding_batch_size]
        try:
            response = client.models.embed_content(
                model=model or active_settings.gemini_embedding_model,
                contents=batch,
                config=types.EmbedContentConfig(task_type=task),
            )
        except errors.APIError as exc:
            raise GeminiServiceError("Gemini could not create embeddings.") from exc

        batch_embeddings = response.embeddings
        if batch_embeddings is None or len(batch_embeddings) != len(batch):
            raise GeminiServiceError("Gemini returned an incomplete embedding response.")

        for embedding in batch_embeddings:
            values = embedding.values
            if not values:
                raise GeminiServiceError("Gemini returned an empty embedding.")
            embeddings.append([float(value) for value in values])

    return embeddings


def generate_text(
    client: genai.Client,
    prompt: str,
    model: str,
    temperature: float,
) -> str:
    try:
        response = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(temperature=temperature),
        )
    except errors.APIError as exc:
        raise GeminiServiceError("Gemini could not generate text.") from exc

    if not response.text:
        raise GeminiServiceError("Gemini returned an empty response.")
    return response.text.strip()


def generate_answer(
    client: genai.Client,
    prompt: str,
    settings: Settings | None = None,
) -> GroundedAnswerDraft:
    active_settings = settings or get_settings()
    try:
        response = client.models.generate_content(
            model=active_settings.gemini_model,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0,
            ),
        )
    except errors.APIError as exc:
        raise GeminiServiceError("Gemini could not generate an answer.") from exc

    if not response.text:
        raise GeminiServiceError("Gemini returned an empty answer.")

    try:
        return GroundedAnswerDraft.model_validate_json(response.text)
    except ValidationError as exc:
        raise GeminiServiceError("Gemini returned an invalid answer format.") from exc
