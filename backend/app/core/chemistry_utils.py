"""Pure-Python chemical identity helpers, reaction parsing, and RDKit limitation notices."""

from __future__ import annotations

import re
from dataclasses import dataclass

DESCRIPTOR_LIMITATIONS: tuple[str, ...] = (
    "RDKit SMILES parsing and sanitization verify valence and bond-graph syntax only; they do NOT validate reaction feasibility, thermodynamics, kinetics, or reaction mechanisms.",
    "Computed physicochemical descriptors (MW, Crippen LogP, TPSA, HBD, HBA, rotatable bonds) do NOT assess synthesis safety, reactivity hazards, toxicity, or solvent-phase ionization equilibria.",
    "Crippen LogP and topological polar surface area (TPSA) are 2D fragment-based estimates computed on the represented neutral/ionic graph and do not account for pH-dependent speciation, temperature, or metal-ligand coordination equilibria.",
    "Tautomerization, metal-organic coordination bonds, and undefined stereocenters can yield distinct canonical SMILES unless explicitly standardized.",
)

DESCRIPTOR_CLAIMS_POLICY: dict[str, bool] = {
    "validates_reaction_feasibility": False,
    "validates_synthesis_safety": False,
    "validates_reaction_mechanism": False,
    "requires_experimental_verification": True,
}

_INCHIKEY_RE = re.compile(r"^[A-Z]{14}-[A-Z]{10}-[A-Z]$")


@dataclass(frozen=True, slots=True)
class ParsedReactionSmiles:
    reactants: tuple[str, ...]
    agents: tuple[str, ...]
    products: tuple[str, ...]
    raw_reaction_smiles: str


def split_component_smiles(segment: str) -> tuple[str, ...]:
    """Split dot-separated SMILES components cleanly while rejecting empty tokens."""
    clean = segment.strip()
    if not clean:
        return ()
    parts = [part.strip() for part in clean.split(".")]
    if any(not p for p in parts):
        raise ValueError("Reaction SMILES contains an empty chemical fragment around '.' separator.")
    return tuple(parts)


def split_reaction_smiles(reaction_smiles: str) -> ParsedReactionSmiles:
    """Parse 'reactants>agents>products' reaction SMILES without inferring feasibility."""
    raw = " ".join(reaction_smiles.strip().split())
    if not raw:
        raise ValueError("Reaction SMILES must not be empty.")
    if " " in raw:
        raise ValueError("Reaction SMILES must not contain whitespace inside notation.")

    sections = raw.split(">")
    if len(sections) != 3:
        raise ValueError(
            "Reaction SMILES must follow 'reactants>agents>products' syntax with exactly two '>' delimiters."
        )

    reactants = split_component_smiles(sections[0])
    agents = split_component_smiles(sections[1])
    products = split_component_smiles(sections[2])
    if not reactants or not products:
        raise ValueError("Reaction SMILES must specify at least one reactant and one product.")

    return ParsedReactionSmiles(
        reactants=reactants,
        agents=agents,
        products=products,
        raw_reaction_smiles=raw,
    )


def normalize_chemical_name(name: str) -> str:
    """Normalize display/search chemical names while preserving meaningful casing/punctuation."""
    return " ".join(name.strip().split())


def is_valid_inchikey_format(value: str | None) -> bool:
    if not value:
        return False
    return bool(_INCHIKEY_RE.match(value.strip().upper()))


def build_reactant_product_associations(
    *,
    reactants: list[dict[str, object]],
    agents: list[dict[str, object]],
    products: list[dict[str, object]],
) -> dict[str, object]:
    """Build deterministic structural summary associating reactants, agents, and products."""
    reactant_keys = [
        str(item.get("inchikey") or item.get("canonical_smiles") or item.get("smiles") or "")
        for item in reactants
    ]
    agent_keys = [
        str(item.get("inchikey") or item.get("canonical_smiles") or item.get("smiles") or "")
        for item in agents
    ]
    product_keys = [
        str(item.get("inchikey") or item.get("canonical_smiles") or item.get("smiles") or "")
        for item in products
    ]
    reactant_heavy = sum(int(item.get("heavy_atom_count") or 0) for item in reactants)
    product_heavy = sum(int(item.get("heavy_atom_count") or 0) for item in products)

    return {
        "reactant_count": len(reactants),
        "agent_count": len(agents),
        "product_count": len(products),
        "reactant_identities": reactant_keys,
        "agent_identities": agent_keys,
        "product_identities": product_keys,
        "heavy_atom_balance_delta": product_heavy - reactant_heavy,
        "feasibility_validated": False,
        "mechanism_validated": False,
        "safety_validated": False,
    }
