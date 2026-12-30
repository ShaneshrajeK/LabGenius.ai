"""PyMuPDF document parser extracting page-bounded text without fabricating OCR support."""

from __future__ import annotations

from typing import Protocol

from app.core.pdf_utils import ParsedPage


class PDFParseError(RuntimeError):
    """Raised when a PDF is encrypted, structurally corrupted, or cannot be opened."""

    def __init__(
        self,
        *,
        code: str,
        message: str,
        pdf_status: str = "malformed",
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.pdf_status = pdf_status
        self.retryable = retryable


class PDFParserProtocol(Protocol):
    parser_engine: str

    def extract_pages(self, payload: bytes, *, max_pages: int = 80) -> tuple[list[ParsedPage], int]: ...


class PyMuPDFExtractor:
    """Real PyMuPDF (fitz) page-boundary text extractor."""

    parser_engine: str = "pymupdf"

    def extract_pages(self, payload: bytes, *, max_pages: int = 80) -> tuple[list[ParsedPage], int]:
        try:
            import fitz  # type: ignore[import-untyped]
        except ImportError as exc:
            raise PDFParseError(
                code="PYMUPDF_UNAVAILABLE",
                message="PyMuPDF (fitz) is not installed in the current Python runtime.",
                pdf_status="malformed",
                retryable=False,
            ) from exc

        if not payload or not payload.startswith(b"%PDF-"):
            raise PDFParseError(
                code="MALFORMED_PDF",
                message="Uploaded payload does not start with a valid PDF signature.",
                pdf_status="malformed",
                retryable=False,
            )

        try:
            doc = fitz.open(stream=payload, filetype="pdf")
        except Exception as exc:
            raise PDFParseError(
                code="MALFORMED_PDF",
                message=f"PyMuPDF could not open PDF stream: {exc}",
                pdf_status="malformed",
                retryable=False,
            ) from exc

        try:
            if getattr(doc, "is_encrypted", False):
                raise PDFParseError(
                    code="ENCRYPTED_PDF_UNSUPPORTED",
                    message=(
                        "PDF is password-protected or encrypted; decrypt before uploading. "
                        "Automated decryption/OCR is not enabled."
                    ),
                    pdf_status="incomplete",
                    retryable=False,
                )

            total_pages = int(len(doc))
            if total_pages <= 0:
                raise PDFParseError(
                    code="EMPTY_PDF_DOCUMENT",
                    message="PDF document contains zero pages.",
                    pdf_status="malformed",
                    retryable=False,
                )

            pages_to_read = min(total_pages, max_pages)
            extracted: list[ParsedPage] = []
            for idx in range(pages_to_read):
                try:
                    page = doc.load_page(idx)
                    raw_text = str(page.get_text("text") or "")
                    image_count = len(page.get_images(full=False))
                    extracted.append(
                        ParsedPage(
                            page_num=idx + 1,
                            text=raw_text,
                            char_count=len(raw_text.strip()),
                            image_count=image_count,
                            extraction_error=None,
                        )
                    )
                except Exception as page_exc:
                    extracted.append(
                        ParsedPage(
                            page_num=idx + 1,
                            text="",
                            char_count=0,
                            image_count=0,
                            extraction_error=str(page_exc),
                        )
                    )
            return extracted, total_pages
        finally:
            doc.close()


def get_pdf_parser() -> PDFParserProtocol:
    return PyMuPDFExtractor()
