import unittest

from google.genai import errors

from app.services.gemini import GeminiServiceError, generate_answer, generate_text
from app.settings import Settings


class FailingModels:
    def __init__(self, error: errors.APIError) -> None:
        self.error = error

    def generate_content(self, **_kwargs: object) -> None:
        raise self.error


class FakeGeminiClient:
    def __init__(self, error: errors.APIError) -> None:
        self.models = FailingModels(error)


class GeminiServiceTests(unittest.TestCase):
    def test_text_generation_explains_quota_errors_without_provider_details(self) -> None:
        provider_error = errors.APIError(
            429,
            {"error": {"message": "private provider detail", "status": "RESOURCE_EXHAUSTED"}},
        )

        with self.assertRaises(GeminiServiceError) as raised:
            generate_text(
                FakeGeminiClient(provider_error),
                "Prompt",
                "gemini-2.5-flash",
                0,
            )

        self.assertIn("text generation quota or rate limit", str(raised.exception))
        self.assertNotIn("private provider detail", str(raised.exception))
        self.assertIs(raised.exception.__cause__, provider_error)

    def test_answer_generation_explains_access_errors(self) -> None:
        provider_error = errors.APIError(
            403,
            {"error": {"message": "private provider detail", "status": "PERMISSION_DENIED"}},
        )

        with self.assertRaises(GeminiServiceError) as raised:
            generate_answer(
                FakeGeminiClient(provider_error),
                "Prompt",
                Settings(_env_file=None),
            )

        self.assertIn("rejected the API key or access", str(raised.exception))
        self.assertNotIn("private provider detail", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
