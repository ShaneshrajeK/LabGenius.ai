"""Pure-Python epistemic separation, evidence traceability, causal guardrails, and version immutability."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

VALID_STANCES: frozenset[str] = frozenset({"supporting", "contradicting", "contextual"})
VALID_TARGET_TYPES: frozenset[str] = frozenset({"finding", "reaction", "experiment_result"})
VALID_VERSION_STATUSES: frozenset[str] = frozenset(
    {"pending_review", "approved", "rejected", "superseded"}
)

_CAUSAL_OVERCLAIM_RE = re.compile(
    r"\b(?:proves?\s+that|definitively\s+causes?|is\s+the\s+sole\s+cause|"
    r"guarantees?\s+(?:yield|selectivity|conversion)|always\s+produces?|"
    r"establishes?\s+causation)\b",
    re.IGNORECASE,
)

CAUSAL_GUARDRAIL_NOTE = (
    "Correlation observed in literature or historical records does not establish causation; "
    "controlled experimental intervention is required to confirm causal mechanism."
)


@dataclass(frozen=True, slots=True)
class TraceableEvidenceCandidate:
    """Authorized project-scoped evidence item eligible for EvidenceReference persistence."""

    ref_id: str
    target_type: str  # finding | reaction | experiment_result
    evidence_type: str  # observed | simulated | predicted | ai_interpreted
    summary: str
    source_label: str
    verification_status: str = "approved"


@dataclass(frozen=True, slots=True)
class GroundedEvidenceSplit:
    supporting_evidence: list[dict[str, Any]]
    contradictory_evidence: list[dict[str, Any]]
    direct_evidence_items: list[dict[str, Any]]
    ai_interpretations: list[dict[str, Any]]
    assumptions: list[str]
    unverified_claims: list[str]
    traceable_links: list[dict[str, str]]


def enforce_causal_guardrails(
    *,
    statement: str,
    rationale: str | None,
    limitations: str | None,
) -> tuple[str, list[str]]:
    """Ensure hypothesis limitations explicitly prevent correlation-as-causation overclaims."""
    flags: list[str] = []
    combined = f"{statement}\n{rationale or ''}"
    if _CAUSAL_OVERCLAIM_RE.search(combined):
        flags.append(
            "Statement/rationale contained strong causal phrasing; experimental validation required before causal claims."
        )

    clean_limits = (limitations or "").strip()
    if CAUSAL_GUARDRAIL_NOTE.lower() not in clean_limits.lower() and "causation" not in clean_limits.lower():
        clean_limits = f"{clean_limits}\n{CAUSAL_GUARDRAIL_NOTE}".strip() if clean_limits else CAUSAL_GUARDRAIL_NOTE
    return clean_limits, flags


def separate_epistemic_layers(
    *,
    available_evidence: dict[str, TraceableEvidenceCandidate],
    requested_supporting: list[dict[str, Any]],
    requested_contradictory: list[dict[str, Any]],
    ai_interpretations: list[str | dict[str, Any]],
    assumptions: list[str],
    unverified_claims: list[str],
) -> GroundedEvidenceSplit:
    """Strictly separate traceable direct evidence, AI interpretation, assumptions, and unverified claims."""
    supporting_out: list[dict[str, Any]] = []
    contradictory_out: list[dict[str, Any]] = []
    direct_out: list[dict[str, Any]] = []
    unverified_out: list[str] = [u.strip() for u in unverified_claims if str(u).strip()]
    traceable_links: list[dict[str, str]] = []
    seen_link_keys: set[tuple[str, str, str]] = set()

    def _process_bucket(items: list[dict[str, Any]], stance: str, target_list: list[dict[str, Any]]) -> None:
        for item in items:
            ref_id = str(item.get("ref_id") or "").strip()
            note = str(item.get("rationale") or item.get("summary") or "").strip()
            candidate = available_evidence.get(ref_id)
            if candidate is None:
                if note:
                    unverified_out.append(f"[Ungrounded {stance} claim]: {note}")
                continue

            entry = {
                "ref_id": candidate.ref_id,
                "target_type": candidate.target_type,
                "evidence_type": candidate.evidence_type,
                "source_label": candidate.source_label,
                "summary": candidate.summary,
                "rationale": note or candidate.summary,
                "support_stance": stance,
                "verification_status": candidate.verification_status,
            }
            target_list.append(entry)

            # Direct evidence contains only verified/observed source records, never unverified AI interpretations
            if candidate.evidence_type == "observed" or candidate.verification_status == "approved":
                direct_out.append(entry)

            link_key = (candidate.target_type, candidate.ref_id, stance)
            if link_key not in seen_link_keys:
                seen_link_keys.add(link_key)
                traceable_links.append(
                    {
                        "target_type": candidate.target_type,
                        "ref_id": candidate.ref_id,
                        "support_stance": stance,
                        "rationale": note or candidate.summary,
                    }
                )

    _process_bucket(requested_supporting, "supporting", supporting_out)
    _process_bucket(requested_contradictory, "contradicting", contradictory_out)

    normalized_ai: list[dict[str, Any]] = []
    for raw_ai in ai_interpretations:
        text = (
            str(raw_ai.get("statement") or raw_ai.get("text") or "").strip()
            if isinstance(raw_ai, dict)
            else str(raw_ai).strip()
        )
        if not text:
            continue
        normalized_ai.append(
            {
                "text": text,
                "evidence_type": "ai_interpreted",
                "promotable_to_finding": False,
                "requires_experimental_validation": True,
            }
        )

    cleaned_assumptions = [str(a).strip() for a in assumptions if str(a).strip()]
    # Deduplicate unverified claims preserving order
    dedup_unverified = list(dict.fromkeys(unverified_out))

    return GroundedEvidenceSplit(
        supporting_evidence=supporting_out,
        contradictory_evidence=contradictory_out,
        direct_evidence_items=direct_out,
        ai_interpretations=normalized_ai,
        assumptions=cleaned_assumptions,
        unverified_claims=dedup_unverified,
        traceable_links=traceable_links,
    )


def assert_version_mutable(
    *,
    approval_status: str,
    is_immutable: bool,
) -> None:
    """Block in-place modification of approved or locked historical hypothesis versions."""
    if is_immutable or approval_status in ("approved", "rejected"):
        raise ValueError(
            f"Hypothesis version with status '{approval_status}' is an immutable historical record. "
            "Create a new revision instead of editing this version."
        )


def resolve_review_transition(
    *,
    current_status: str,
    is_immutable: bool,
    decision: str,
) -> tuple[str, bool, str]:
    """Validate approval/rejection state transitions and return (version_status, lock_immutable, parent_status)."""
    assert_version_mutable(approval_status=current_status, is_immutable=is_immutable)
    if decision not in ("approved", "rejected"):
        raise ValueError(f"Unsupported review decision '{decision}'. Expected 'approved' or 'rejected'.")
    if decision == "approved":
        return "approved", True, "approved"
    return "rejected", True, "rejected"
