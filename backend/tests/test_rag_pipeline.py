import unittest
from unittest.mock import Mock, patch

import pymupdf

from app.schemas.rag import FALLBACK_ANSWER, GroundedAnswerDraft
from app.services.pdf_processing import (
    PdfPage,
    chunk_pages,
    extract_pdf_pages,
)
from app.services.rag import answer_question
from app.settings import Settings


class FakeCollection:
    def __init__(self, distance: float = 0.1) -> None:
        self.distance = distance

    def query(self, **_: object) -> dict[str, list]:
        return {
            "ids": [["document-1:0"]],
            "documents": [["The guide says to restart the service."]],
            "metadatas": [
                [
                    {
                        "document_id": "document-1",
                        "filename": "guide.pdf",
                        "page_number": 2,
                    }
                ]
            ],
            "distances": [[self.distance]],
        }


class PdfProcessingTests(unittest.TestCase):
    def test_extracts_text_with_one_based_page_numbers(self) -> None:
        document = pymupdf.open()
        page = document.new_page()
        page.insert_text((72, 72), "RagKit setup guide")
        pdf_bytes = document.tobytes()
        document.close()

        pages = extract_pdf_pages(pdf_bytes)

        self.assertEqual(len(pages), 1)
        self.assertEqual(pages[0].page_number, 1)
        self.assertIn("RagKit setup guide", pages[0].text)

    def test_chunks_long_pages_with_overlap_and_page_metadata(self) -> None:
        pages = [PdfPage(page_number=3, text="abcdefghij klmnopqrst")]

        chunks = chunk_pages(pages, chunk_size=10, chunk_overlap=3)

        self.assertGreater(len(chunks), 1)
        self.assertTrue(all(chunk.page_number == 3 for chunk in chunks))
        self.assertTrue(all(len(chunk.text) <= 10 for chunk in chunks))
        self.assertEqual([chunk.index for chunk in chunks], list(range(len(chunks))))


class RetrievalAndCitationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.settings = Settings(
            _env_file=None,
            gemini_api_key="test-key",
            minimum_similarity_score=0.35,
        )

    @patch("app.services.rag.embed_texts", return_value=[[0.1, 0.2]])
    @patch(
        "app.services.rag.generate_answer",
        return_value=GroundedAnswerDraft(
            supported=True,
            answer="Restart the service.",
            citation_ids=["S1"],
        ),
    )
    def test_returns_answer_with_only_valid_retrieved_citations(
        self,
        generate_answer_mock: Mock,
        __: object,
    ) -> None:
        response = answer_question(
            "How do I restart it?",
            FakeCollection(),
            object(),
            settings=self.settings,
        )

        self.assertTrue(response.grounded)
        self.assertEqual(response.answer, "Restart the service.")
        self.assertEqual(response.retrieved_chunks[0].filename, "guide.pdf")
        self.assertEqual(response.retrieved_chunks[0].page_number, 2)
        self.assertGreaterEqual(response.retrieved_chunks[0].similarity_score, 0.35)
        self.assertEqual(response.retrieved_chunks[0].rank, 1)
        self.assertIn("restart the service", response.retrieved_chunks[0].text)
        self.assertEqual(response.citations[0].source_id, "S1")
        self.assertEqual(response.citations[0].page_number, 2)
        self.assertIn("Question: How do I restart it?", response.prompt)
        self.assertIsNotNone(response.timings)
        self.assertGreaterEqual(response.timings.total_ms, 0)
        self.assertTrue(response.grounding_checks.evidence_above_threshold)
        self.assertTrue(response.grounding_checks.citations_valid)
        self.assertIn(
            "The guide says to restart the service.",
            generate_answer_mock.call_args.args[1],
        )

    @patch("app.services.rag.embed_texts", return_value=[[0.1, 0.2]])
    @patch("app.services.rag.generate_answer")
    def test_returns_fallback_without_calling_model_for_weak_matches(
        self,
        generate_answer_mock: Mock,
        _: object,
    ) -> None:
        response = answer_question(
            "How do I restart it?",
            FakeCollection(distance=0.9),
            object(),
            settings=self.settings,
        )

        self.assertFalse(response.grounded)
        self.assertEqual(response.answer, FALLBACK_ANSWER)
        self.assertEqual(response.citations, [])
        self.assertIsNone(response.prompt)
        self.assertFalse(response.grounding_checks.evidence_above_threshold)
        generate_answer_mock.assert_not_called()

    @patch("app.services.rag.embed_texts", return_value=[[0.1, 0.2]])
    @patch(
        "app.services.rag.generate_answer",
        return_value=GroundedAnswerDraft(
            supported=True,
            answer="Unsupported citation.",
            citation_ids=["S9"],
        ),
    )
    def test_rejects_citation_ids_not_present_in_retrieved_sources(
        self,
        _: object,
        __: object,
    ) -> None:
        response = answer_question(
            "How do I restart it?",
            FakeCollection(),
            object(),
            settings=self.settings,
        )

        self.assertFalse(response.grounded)
        self.assertEqual(response.answer, FALLBACK_ANSWER)
        self.assertEqual(response.citations, [])
        self.assertTrue(response.grounding_checks.citations_present)
        self.assertFalse(response.grounding_checks.citations_valid)

    @patch("app.services.rag.embed_texts", return_value=[[0.1, 0.2]])
    @patch(
        "app.services.rag.generate_answer",
        return_value=GroundedAnswerDraft(
            supported=False,
            answer="I don't know.",
            citation_ids=[],
        ),
    )
    def test_rejects_answer_the_model_marks_unsupported(
        self,
        _: object,
        __: object,
    ) -> None:
        response = answer_question(
            "How do I restart it?",
            FakeCollection(),
            object(),
            settings=self.settings,
        )

        self.assertFalse(response.grounded)
        self.assertEqual(response.answer, FALLBACK_ANSWER)
        self.assertFalse(response.grounding_checks.model_supported)


if __name__ == "__main__":
    unittest.main()
