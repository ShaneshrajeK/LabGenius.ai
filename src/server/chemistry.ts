// src/server/chemistry.ts
// Pure-TypeScript SMILES parser & molecular descriptor estimator (Node.js runtime).
// Note: Does NOT replace native RDKit or validate reaction feasibility, mechanism, or safety.
import crypto from "node:crypto";

const ATOMIC_MASS: Record<string, number> = {
  C: 12.011,
  H: 1.008,
  N: 14.007,
  O: 15.999,
  S: 32.06,
  P: 30.974,
  F: 18.998,
  Cl: 35.45,
  Br: 79.904,
  I: 126.904,
  B: 10.81,
  Si: 28.085,
  Pd: 106.42,
  Cu: 63.546,
  K: 39.098,
  Na: 22.99,
};

export interface ChemicalAnalysisResult {
  smiles: string;
  canonical_smiles: string;
  inchi_key: string;
  molecular_formula: string;
  molecular_weight: number;
  logp: number;
  tpsa: number;
  hbd: number;
  hba: number;
  rotatable_bonds: number;
  source_note: string;
  limitations_notice: string;
}

export function analyzeSmilesString(rawSmiles: string): ChemicalAnalysisResult {
  const smiles = rawSmiles.trim();
  if (!smiles || smiles.length > 500) {
    throw new Error("Please provide a valid non-empty SMILES string (max 500 characters).");
  }
  if (/[^A-Za-z0-9@+\-\[\]\(\)\\\/=#$%.:~]/.test(smiles)) {
    throw new Error("SMILES contains invalid characters.");
  }

  let openParens = 0;
  let openBrackets = 0;
  for (const ch of smiles) {
    if (ch === "(") openParens++;
    if (ch === ")") openParens--;
    if (ch === "[") openBrackets++;
    if (ch === "]") openBrackets--;
    if (openParens < 0 || openBrackets < 0) {
      throw new Error("Unbalanced parentheses or brackets in SMILES string.");
    }
  }
  if (openParens !== 0 || openBrackets !== 0) {
    throw new Error("Unbalanced parentheses or brackets in SMILES string.");
  }

  const counts: Record<string, number> = {};
  const tokenRegex = /\[([^\]]+)\]|(Cl|Br|Si|Pd|Cu|Na|[CNOSPFIBcnosp])/g;
  let match: RegExpExecArray | null;
  let aromaticCount = 0;
  let hbdEst = 0;
  let hbaEst = 0;
  let totalAtoms = 0;

  while ((match = tokenRegex.exec(smiles)) !== null) {
    const bracket = match[1];
    if (bracket) {
      const elMatch = /^(Cl|Br|Si|Pd|Cu|Na|[A-Z][a-z]?|[cnosp])/.exec(bracket);
      if (elMatch) {
        const el =
          elMatch[1].length === 1
            ? elMatch[1].toUpperCase()
            : elMatch[1][0].toUpperCase() + elMatch[1].slice(1);
        counts[el] = (counts[el] ?? 0) + 1;
        totalAtoms++;
        if (el === "N" || el === "O") hbaEst++;
        const hMatch = /H(\d*)/.exec(bracket);
        if (hMatch) {
          const hCount = hMatch[1] ? Number(hMatch[1]) : 1;
          counts["H"] = (counts["H"] ?? 0) + hCount;
          if (el === "N" || el === "O") hbdEst += hCount;
        }
      }
      continue;
    }
    const sym = match[2];
    const isAromatic = sym === sym.toLowerCase();
    const el =
      sym.length === 1 ? sym.toUpperCase() : sym[0].toUpperCase() + sym.slice(1);
    counts[el] = (counts[el] ?? 0) + 1;
    totalAtoms++;
    if (isAromatic) aromaticCount++;
    if (el === "O" || el === "N") {
      hbaEst++;
      if (!isAromatic && el === "O") hbdEst += 1;
    }
  }

  if (totalAtoms === 0) {
    throw new Error("Could not parse any valid atomic symbols from SMILES.");
  }

  // Estimate implicit hydrogens using degree of unsaturation (rings, pi bonds, aromatic atoms)
  if (!counts["H"]) {
    const c = counts["C"] ?? 0;
    const n = counts["N"] ?? 0;
    const halogens =
      (counts["F"] ?? 0) + (counts["Cl"] ?? 0) + (counts["Br"] ?? 0) + (counts["I"] ?? 0);
    const doubleBonds = (smiles.match(/=/g) ?? []).length;
    const tripleBonds = (smiles.match(/#/g) ?? []).length;
    const ringDigits = (smiles.match(/(?<!%)\d/g) ?? []).length;
    const rings = Math.floor(ringDigits / 2);
    // Aromatic rings carry ~1 unsaturation per 2 aromatic heavy atoms plus the ring closure itself
    const aromaticUnsat = aromaticCount > 0 ? Math.ceil((aromaticCount - 1) / 2) : 0;
    const unsat = doubleBonds + 2 * tripleBonds + rings + aromaticUnsat;
    const estH = Math.max(0, 2 * c + 2 + n - halogens - 2 * unsat);
    if (estH > 0) counts["H"] = estH;
  }

  let mw = 0;
  const formulaOrder = ["C", "H", ...Object.keys(counts).filter((e) => e !== "C" && e !== "H").sort()];
  const formulaParts: string[] = [];
  for (const el of formulaOrder) {
    const cnt = counts[el] ?? 0;
    if (cnt <= 0) continue;
    mw += (ATOMIC_MASS[el] ?? 12) * cnt;
    formulaParts.push(cnt === 1 ? el : `${el}${cnt}`);
  }

  const cCount = counts["C"] ?? 0;
  const nCount = counts["N"] ?? 0;
  const oCount = counts["O"] ?? 0;
  const sCount = counts["S"] ?? 0;
  const clBrCount = (counts["Cl"] ?? 0) + (counts["Br"] ?? 0);
  const logp = Number((0.46 * cCount - 0.65 * oCount - 0.52 * nCount + 0.65 * clBrCount).toFixed(2));
  const tpsa = Number((20.23 * oCount + 26.02 * nCount + 25.3 * sCount).toFixed(2));
  const rotatableBonds = Math.max(
    0,
    (smiles.match(/[A-Z][a-z]?/g)?.length ?? 1) - aromaticCount - (smiles.match(/=/g)?.length ?? 0) - 2
  );

  const hashHex = crypto.createHash("sha256").update(smiles).digest("hex").toUpperCase();
  const synthKey = `EST-${hashHex.slice(0, 14)}-${hashHex.slice(14, 24)}-N`;

  return {
    smiles,
    canonical_smiles: smiles,
    inchi_key: synthKey,
    molecular_formula: formulaParts.join(""),
    molecular_weight: Number(mw.toFixed(2)),
    logp,
    tpsa,
    hbd: Math.min(hbdEst, oCount + nCount),
    hba: hbaEst,
    rotatable_bonds: rotatableBonds,
    source_note: "estimated_ts_smiles_parser",
    limitations_notice:
      "Descriptor estimates calculated via lightweight TypeScript SMILES parsing inside the Node.js runtime. They do not replace RDKit canonicalization, verify chemical feasibility, or assess safety.",
  };
}
