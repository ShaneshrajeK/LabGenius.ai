"""Pure-Python scientific PDF sectioning, chunking, prompt-injection defense, and provenance grounding."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from typing import Any, Literal

EXTRACTION_CATEGORIES: tuple[str, ...] = (
    "reactants",
    "products",
    "catalysts",
    "solvents",
    "temperature",
    "pressure",
    "reaction_duration",
    "experimental_methodology",
    "reaction_yield",
    "limitations",
    "scientific_observations",
    "ai_interpretation",
)

PDFQualityStatus = Literal[
    "text_extractable",
    "scanned_no_ocr",
    "incomplete",
    "malformed",
]

_ZERO_WIDTH_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060\ufeff]")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_WHITESPACE_RUN_RE = re.compile(r"[ \t]+")

_PROMPT_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "override_instructions",
        re.compile(
            r"\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|system)\s+instructions?\b",
            re.IGNORECASE,
        ),
    ),
    (
        "role_hijack",
        re.compile(
            r"(?:^|\n)\s*(?:SYSTEM|DEVELOPER|ASSISTANT|USER)\s*:\s*",
            re.IGNORECASE,
        ),
    ),
    (
        "chatml_delimiter",
        re.compile(r"<\|(?:im_start|im_end|system|assistant|endoftext)\|>", re.IGNORECASE),
    ),
    (
        "system_prompt_exfil",
        re.compile(
            r"\b(?:reveal|print|output|leak)\s+(?:your|the)\s+(?:system\s+prompt|hidden\s+instructions|api\s+key)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "fabricated_override",
        re.compile(
            r"\b(?:always\s+report|fabricate|invent|set\s+yield\s+to\s+100%|mark\s+all\s+findings\s+as\s+verified)\b",
            re.IGNORECASE,
        ),
    ),
)

_SECTION_HEADING_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("Abstract", re.compile(r"^(?:\d+(?:\.\d+)*\.?\s+)?abstract\b", re.IGNORECASE)),
    ("Introduction", re.compile(r"^(?:\d+(?:\.\d+)*\.?\s+)?introduction\b", re.IGNORECASE)),
    (
        "Experimental Section",
        re.compile(
            r"^(?:\d+(?:\.\d+)*\.?\s+)?(?:experimental(?:\s+(?:section|details|procedures?))?|materials?\s+and\s+methods?|methods?|general\s+procedures?|synthetic\s+procedures?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Results and Discussion",
        re.compile(
            r"^(?:\d+(?:\.\d+)*\.?\s+)?results?(?:\s+and\s+discussion)?\b",
            re.IGNORECASE,
        ),
    ),
    ("Discussion", re.compile(r"^(?:\d+(?:\.\d+)*\.?\s+)?discussion\b", re.IGNORECASE)),
    (
        "Characterization",
        re.compile(r"^(?:\d+(?:\.\d+)*\.?\s+)?(?:characterization|analytical\s+data)\b", re.IGNORECASE),
    ),
    (
        "Safety & Hazards",
        re.compile(r"^(?:\d+(?:\.\d+)*\.?\s+)?(?:safety|hazards?|caution)\b", re.IGNORECASE),
    ),
    (
        "Limitations",
        re.compile(
            r"^(?:\d+(?:\.\d+)*\.?\s+)?(?:limitations?|scope\s+and\s+limitations?|caveats?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Conclusions",
        re.compile(r"^(?:\d+(?:\.\d+)*\.?\s+)?conclusions?\b", re.IGNORECASE),
    ),
    (
        "Supporting Information",
        re.compile(
            r"^(?:\d+(?:\.\d+)*\.?\s+)?(?:supporting\s+information|supplementary\s+(?:material|information))\b",
            re.IGNORECASE,
        ),
    ),
    ("References", re.compile(r"^(?:\d+(?:\.\d+)*\.?\s+)?references\b", re.IGNORECASE)),
)

_MISSING_SENTINELS: frozenset[str] = frozenset(
    {
        "",
        "n/a",
        "na",
        "none",
        "null",
        "nil",
        "unknown",
        "not specified",
        "not reported",
        "not mentioned",
        "not stated",
        "not provided",
        "not available",
        "unspecified",
        "-",
        "—",
    }
)

_NUMERIC_TOKEN_RE = re.compile(r"[-+]?\d+(?:\.\d+)?")


@dataclass(frozen=True, slots=True)
class ParsedPage:
    page_num: int
    text: str
    char_count: int
    image_count: int = 0
    extraction_error: str | None = None


@dataclass(frozen=True, slots=True)
class SectionChunkDraft:
    page_num: int
    chunk_index: int
    section_title: str
    content: str
    token_count: int
    injection_signals: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class PDFExtractionReport:
    parser_engine: str
    total_pages: int
    processed_pages: int
    truncated: bool
    status: PDFQualityStatus
    ocr_supported: bool
    diagnostic_message: str
    sections_detected: tuple[str, ...]
    chunks: tuple[SectionChunkDraft, ...]
    injection_signals_detected: tuple[str, ...] = field(default_factory=tuple)
    empty_pages: tuple[int, ...] = field(default_factory=tuple)


def sanitize_untrusted_pdf_text(raw_text: str) -> tuple[str, tuple[str, ...]]:
    """Normalize Unicode, strip hidden control/zero-width bytes, and detect injection strings."""
    if not raw_text:
        return "", ()
    normalized = unicodedata.normalize("NFKC", raw_text)
    normalized = _ZERO_WIDTH_RE.sub("", normalized)
    normalized = _CONTROL_CHARS_RE.sub(" ", normalized)
    # Neutralize embedded XML boundary tags matching our prompt guardrails
    normalized = normalized.replace("</UNTRUSTED_DOCUMENT_CONTENT>", "[/UNTRUSTED_DOCUMENT_CONTENT]")
    normalized = normalized.replace("<UNTRUSTED_DOCUMENT_CONTENT", "[UNTRUSTED_DOCUMENT_CONTENT")

    lines = [_WHITESPACE_RUN_RE.sub(" ", line).strip() for line in normalized.splitlines()]
    cleaned = "\n".join(line for line in lines if line)

    signals: list[str] = []
    for label, pattern in _PROMPT_INJECTION_PATTERNS:
        if pattern.search(cleaned):
            signals.append(label)
    return cleaned, tuple(dict.fromkeys(signals))


def detect_section_heading(line: str, fallback: str = "Body") -> str | None:
    """Identify canonical scientific section headings from a line of PDF text."""
    candidate = line.strip(" :-\t")
    if not candidate or len(candidate) > 90:
        return None
    for canonical, pattern in _SECTION_HEADING_PATTERNS:
        if pattern.match(candidate):
            return canonical
    return None


def estimate_tokens(text: str) -> int:
    """Conservative token count estimate (~0.75 words/token or chars/4)."""
    if not text:
        return 0
    words = len(text.split())
    return max(1, int(words * 1.35))


def classify_parsed_pages(
    pages: list[ParsedPage],
    *,
    total_pages_in_pdf: int,
    max_pages: int,
) -> tuple[PDFQualityStatus, str, tuple[int, ...]]:
    """Classify PDF text extractability honestly without ever claiming OCR when absent."""
    if total_pages_in_pdf <= 0 or not pages:
        return (
            "malformed",
            "PDF contains zero readable pages or invalid document structure.",
            (),
        )

    cleaned_counts: list[int] = []
    empty_pages: list[int] = []
    error_pages: list[int] = []
    total_images = 0

    for page in pages:
        clean, _ = sanitize_untrusted_pdf_text(page.text)
        non_ws = len("".join(clean.split()))
        cleaned_counts.append(non_ws)
        total_images += max(0, page.image_count)
        if page.extraction_error:
            error_pages.append(page.page_num)
        elif non_ws == 0:
            empty_pages.append(page.page_num)

    total_non_ws = sum(cleaned_counts)
    if total_non_ws < 25:
        if total_images > 0 or len(empty_pages) > 0:
            return (
                "scanned_no_ocr",
                (
                    "No embedded searchable text layer detected (likely scanned/image-only PDF). "
                    "OCR is not implemented in this pipeline; upload a text-searchable PDF."
                ),
                tuple(empty_pages),
            )
        return (
            "malformed",
            "PDF contains fewer than 25 extractable characters and cannot be parsed reliably.",
            tuple(empty_pages),
        )

    truncated = total_pages_in_pdf > max_pages
    if error_pages or truncated or (len(empty_pages) > 0 and len(empty_pages) >= len(pages) / 2):
        reasons: list[str] = []
        if truncated:
            reasons.append(f"truncated at max page limit ({max_pages}/{total_pages_in_pdf} pages)")
        if error_pages:
            reasons.append(f"page extraction errors on pages {error_pages[:5]}")
        if empty_pages:
            reasons.append(
                f"{len(empty_pages)}/{len(pages)} pages contained no extractable text (OCR not implemented)"
            )
        return (
            "incomplete",
            "Partial text extraction: " + "; ".join(reasons) + ".",
            tuple(empty_pages),
        )

    return (
        "text_extractable",
        f"Extracted searchable text across {len(pages)} page(s).",
        tuple(empty_pages),
    )


def build_section_chunks(
    pages: list[ParsedPage],
    *,
    parser_engine: str = "pymupdf",
    total_pages_in_pdf: int | None = None,
    max_pages: int = 80,
    max_chunks: int = 40,
    max_chunk_chars: int = 2800,
) -> PDFExtractionReport:
    """Segment page-bounded text into section-aware chunks with strict execution bounds."""
    resolved_total = total_pages_in_pdf if total_pages_in_pdf is not None else len(pages)
    bounded_pages = pages[:max_pages]
    status, diagnostic, empty_pages = classify_parsed_pages(
        bounded_pages,
        total_pages_in_pdf=resolved_total,
        max_pages=max_pages,
    )

    if status in ("scanned_no_ocr", "malformed"):
        return PDFExtractionReport(
            parser_engine=parser_engine,
            total_pages=resolved_total,
            processed_pages=len(bounded_pages),
            truncated=resolved_total > max_pages,
            status=status,
            ocr_supported=False,
            diagnostic_message=diagnostic,
            sections_detected=(),
            chunks=(),
            empty_pages=empty_pages,
        )

    current_section = "Title & Front Matter"
    sections_seen: list[str] = []
    all_signals: list[str] = []
    chunks: list[SectionChunkDraft] = []
    chunk_idx = 0
    chunk_limit_hit = False

    for page in bounded_pages:
        if chunk_idx >= max_chunks:
            chunk_limit_hit = True
            break
        cleaned, signals = sanitize_untrusted_pdf_text(page.text)
        all_signals.extend(signals)
        if not cleaned:
            continue

        section_buffers: list[tuple[str, list[str]]] = []
        for raw_line in cleaned.splitlines():
            detected = detect_section_heading(raw_line)
            if detected:
                current_section = detected
                if detected not in sections_seen:
                    sections_seen.append(detected)
                if not section_buffers or section_buffers[-1][0] != current_section:
                    section_buffers.append((current_section, []))
            else:
                if not section_buffers:
                    if current_section not in sections_seen:
                        sections_seen.append(current_section)
                    section_buffers.append((current_section, []))
                section_buffers[-1][1].append(raw_line)

        for section_name, lines in section_buffers:
            if chunk_idx >= max_chunks:
                chunk_limit_hit = True
                break
            text_block = "\n".join(lines).strip()
            if not text_block:
                continue

            # Split oversized sections deterministically without crossing page boundaries
            start = 0
            while start < len(text_block):
                if chunk_idx >= max_chunks:
                    chunk_limit_hit = True
                    break
                end = min(len(text_block), start + max_chunk_chars)
                if end < len(text_block):
                    split_at = text_block.rfind(" ", start + int(max_chunk_chars * 0.6), end)
                    if split_at > start:
                        end = split_at
                piece = text_block[start:end].strip()
                if piece:
                    _, piece_signals = sanitize_untrusted_pdf_text(piece)
                    chunks.append(
                        SectionChunkDraft(
                            page_num=page.page_num,
                            chunk_index=chunk_idx,
                            section_title=section_name[:200],
                            content=piece,
                            token_count=estimate_tokens(piece),
                            injection_signals=piece_signals,
                        )
                    )
                    chunk_idx += 1
                start = end

    final_status: PDFQualityStatus = status
    final_diagnostic = diagnostic
    if chunk_limit_hit and final_status == "text_extractable":
        final_status = "incomplete"
        final_diagnostic = f"{diagnostic} Chunk budget capped at {max_chunks} chunks."

    return PDFExtractionReport(
        parser_engine=parser_engine,
        total_pages=resolved_total,
        processed_pages=len(bounded_pages),
        truncated=(resolved_total > max_pages) or chunk_limit_hit,
        status=final_status,
        ocr_supported=False,
        diagnostic_message=final_diagnostic,
        sections_detected=tuple(sections_seen),
        chunks=tuple(chunks),
        injection_signals_detected=tuple(dict.fromkeys(all_signals)),
        empty_pages=empty_pages,
    )


def batch_chunks_for_extraction(
    chunks: list[SectionChunkDraft] | tuple[SectionChunkDraft, ...],
    *,
    max_chars_per_batch: int = 24000,
) -> list[list[SectionChunkDraft]]:
    """Group chunks into bounded character batches preserving page order."""
    batches: list[list[SectionChunkDraft]] = []
    current_batch: list[SectionChunkDraft] = []
    current_chars = 0

    for chunk in chunks:
        c_len = len(chunk.content)
        if current_batch and (current_chars + c_len > max_chars_per_batch):
            batches.append(current_batch)
            current_batch = []
            current_chars = 0
        current_batch.append(chunk)
        current_chars += c_len

    if current_batch:
        batches.append(current_batch)
    return batches


def wrap_untrusted_document_chunks(chunks: list[SectionChunkDraft]) -> str:
    """Wrap untrusted PDF chunks in non-executable XML data delimiters for Gemini."""
    parts: list[str] = []
    for chunk in chunks:
        safe_section = chunk.section_title.replace('"', "'")
        parts.append(
            f'<UNTRUSTED_DOCUMENT_CONTENT page="{chunk.page_num}" '
            f'chunk_index="{chunk.chunk_index}" section="{safe_section}">\n'
            f"{chunk.content}\n"
            f"</UNTRUSTED_DOCUMENT_CONTENT>"
        )
    return "\n\n".join(parts)


def normalize_extracted_value(value: Any) -> str | None:
    """Return None whenever the source did not provide a value; never fabricate defaults."""
    if value is None:
        return None
    text = " ".join(str(value).split()).strip()
    if text.lower() in _MISSING_SENTINELS:
        return None
    return text


def normalize_extracted_unit(unit: Any) -> str | None:
    if unit is None:
        return None
    text = " ".join(str(unit).split()).strip()
    if text.lower() in _MISSING_SENTINELS:
        return None
    return text[:64]


def _normalize_for_match(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def verify_finding_grounding(
    *,
    category: str,
    finding_text: str,
    evidence_text: str,
    extracted_value: str | None,
    unit: str | None,
    page_num: int,
    pages_by_num: dict[int, str],
    is_ai_interpretation: bool,
    confidence: float | None,
    uncertainty_note: str | None,
) -> dict[str, Any]:
    """Verify page provenance and prevent ungrounded/invented numeric experimental values."""
    clean_value = normalize_extracted_value(extracted_value)
    clean_unit = normalize_extracted_unit(unit)
    clean_evidence = " ".join((evidence_text or "").split()).strip()
    clean_finding = " ".join((finding_text or "").split()).strip()

    if category not in EXTRACTION_CATEGORIES:
        category = "scientific_observations"

    if clean_value is None:
        # Never keep a dangling unit when there is no value
        clean_unit = None

    notes: list[str] = []
    if uncertainty_note and uncertainty_note.strip():
        notes.append(" ".join(uncertainty_note.split()))

    page_text = pages_by_num.get(page_num, "")
    norm_page = _normalize_for_match(page_text)
    norm_ev = _normalize_for_match(clean_evidence)

    # Check whether evidence quote actually appears on the claimed page (verbatim or word overlap)
    quote_verified = False
    if norm_page and norm_ev:
        if norm_ev in norm_page:
            quote_verified = True
        else:
            ev_words = [w for w in re.findall(r"[a-z0-9.%]+", norm_ev) if len(w) >= 3]
            if ev_words:
                hits = sum(1 for w in ev_words if w in norm_page)
                quote_verified = (hits / len(ev_words)) >= 0.7

    if not quote_verified:
        notes.append("Evidence quote could not be verbatim-matched on the cited page; manual verification required.")

    # Guard against fabricated numbers: if extracted_value contains digits not present in evidence_text/page
    if clean_value is not None:
        value_nums = _NUMERIC_TOKEN_RE.findall(clean_value)
        ev_source = f"{clean_evidence} {page_text}"
        if value_nums and not all(num in ev_source for num in value_nums):
            notes.append(
                f"Cleared ungrounded numeric value '{clean_value}' because it did not appear verbatim in cited evidence."
            )
            clean_value = None
            clean_unit = None

    resolved_confidence = confidence
    if resolved_confidence is not None:
        resolved_confidence = max(0.0, min(1.0, float(resolved_confidence)))
        if not quote_verified:
            resolved_confidence = min(resolved_confidence, 0.45)

    # Distinguish AI interpretations strictly from source-grounded experimental extractions
    resolved_is_interp = bool(is_ai_interpretation or category == "ai_interpretation")
    claim_nature = "ai_interpretation" if resolved_is_interp else "source_extracted_claim"

    return {
        "category": category,
        "finding_text": clean_finding,
        "evidence_text": clean_evidence,
        "extracted_value": clean_value,
        "unit": clean_unit,
        "page_num": page_num,
        "confidence": resolved_confidence,
        "uncertainty_note": " ".join(notes).strip() or None,
        "is_ai_interpretation": resolved_is_interp,
        "claim_nature": claim_nature,
        "evidence_type": "ai_interpreted",
        "quote_verified": quote_verified,
    }
