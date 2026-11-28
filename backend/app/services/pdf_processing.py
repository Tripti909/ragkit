import re
from dataclasses import dataclass

import pymupdf


class PdfProcessingError(ValueError):
    pass


@dataclass(frozen=True)
class PdfPage:
    page_number: int
    text: str


@dataclass(frozen=True)
class TextChunk:
    index: int
    page_number: int
    text: str


def extract_pdf_pages(pdf_bytes: bytes) -> list[PdfPage]:
    if not pdf_bytes:
        raise PdfProcessingError("The uploaded PDF is empty.")

    try:
        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as document:
            if document.needs_pass:
                raise PdfProcessingError("Password-protected PDFs are not supported.")

            return [
                PdfPage(page_number=index + 1, text=page.get_text("text"))
                for index, page in enumerate(document)
            ]
    except pymupdf.FileDataError as exc:
        raise PdfProcessingError("The uploaded file is not a readable PDF.") from exc


def chunk_pages(
    pages: list[PdfPage],
    chunk_size: int,
    chunk_overlap: int,
) -> list[TextChunk]:
    if chunk_size <= 0:
        raise ValueError("chunk_size must be greater than zero")
    if chunk_overlap < 0 or chunk_overlap >= chunk_size:
        raise ValueError("chunk_overlap must be between zero and chunk_size - 1")

    chunks: list[TextChunk] = []
    for page in pages:
        text = re.sub(r"\s+", " ", page.text).strip()
        start = 0

        while start < len(text):
            end = min(start + chunk_size, len(text))
            if end < len(text):
                break_at = text.rfind(" ", start + chunk_size // 2, end)
                if break_at > start:
                    end = break_at

            chunk_text = text[start:end].strip()
            if chunk_text:
                chunks.append(
                    TextChunk(
                        index=len(chunks),
                        page_number=page.page_number,
                        text=chunk_text,
                    )
                )

            if end >= len(text):
                break
            start = max(end - chunk_overlap, start + 1)

    return chunks
