// src/lib/designTokens.ts
// Centralized Stage 02 visual & semantic chart tokens shared across Plotly and UI modules.
import type { PlotlyTrace } from "plotly.js-dist-min";

export const CHART_COLORS = {
  // Empirical & Laboratory Observations
  actualObserved: "#047857",
  actualObservedMarker: "#065F46",

  // Surrogate Model Predictions & Calibration
  modelPrediction: "#0369A1",
  modelPredictionSecondary: "#1E293B",

  // Prediction Uncertainty (±1σ Shaded Band & Error Whiskers)
  uncertaintyBandFill: "rgba(3, 105, 161, 0.14)",
  uncertaintyBandEdge: "rgba(3, 105, 161, 0.30)",
  uncertaintyErrorBar: "rgba(3, 105, 161, 0.55)",

  // Optimization & Benchmarks
  optimizationCandidate: "#0F766E",
  baselineRandom: "#64748B",

  // Model Error Comparison Bars
  rmseBar: "#1E293B",
  maeBar: "#0F766E",

  // Literature & Hypothesis Semantics
  literatureDerived: "#0E7490",
  approvedState: "#047857",
  pendingState: "#B45309",

  // Plot Canvas & Axes
  paperBg: "#FFFFFF",
  plotBg: "#F8FAFC",
  gridColor: "#E2E8F0",
  zeroLineColor: "#CBD5E1",
  axisText: "#334155",
} as const;

export function buildUncertaintyBandTraces(
  xLabels: string[],
  means: number[],
  stds: number[],
  meanLabel: string
): PlotlyTrace[] {
  const upper = means.map((m, idx) => m + (stds[idx] ?? 0));
  const lower = means.map((m, idx) => m - (stds[idx] ?? 0));
  return [
    {
      type: "scatter",
      mode: "lines",
      x: xLabels,
      y: upper,
      line: { width: 0, color: CHART_COLORS.uncertaintyBandEdge },
      showlegend: false,
      hoverinfo: "skip",
    },
    {
      type: "scatter",
      mode: "lines",
      x: xLabels,
      y: lower,
      fill: "tonexty",
      fillcolor: CHART_COLORS.uncertaintyBandFill,
      line: { width: 0, color: CHART_COLORS.uncertaintyBandEdge },
      name: "±1σ Uncertainty Band",
      hoverinfo: "skip",
    },
    {
      type: "scatter",
      mode: "lines+markers",
      name: meanLabel,
      x: xLabels,
      y: means,
      line: { color: CHART_COLORS.modelPrediction, width: 2 },
      marker: { color: CHART_COLORS.modelPrediction, size: 7 },
    },
  ];
}
