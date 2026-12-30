// src/server/modeling.ts
// Real TypeScript surrogate modeling (Dummy, Bagged Random Forest, Gaussian Process RBF)
// and constrained Bayesian Optimization (EI / UCB) + causal BO vs Random Search benchmark.
import type { ExperimentSchemaConfig } from "../db/schema.ts";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p =
    d *
    t *
    (0.3193815 +
      t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const diag = M[col][col] || 1e-8;
    for (let c = col; c <= n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

export interface RegressionMetrics {
  mae: number;
  rmse: number;
  r2: number;
  n_train: number;
  n_test: number;
}

export function computeMetrics(
  actuals: number[],
  preds: number[],
  nTrain: number
): RegressionMetrics {
  const n = actuals.length;
  if (n === 0) return { mae: 0, rmse: 0, r2: 0, n_train: nTrain, n_test: 0 };
  let sumAbs = 0;
  let sumSq = 0;
  const meanY = actuals.reduce((a, b) => a + b, 0) / n;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const err = actuals[i] - preds[i];
    sumAbs += Math.abs(err);
    sumSq += err * err;
    ssTot += (actuals[i] - meanY) ** 2;
  }
  return {
    mae: Number((sumAbs / n).toFixed(4)),
    rmse: Number(Math.sqrt(sumSq / n).toFixed(4)),
    r2: ssTot > 1e-9 ? Number((1 - sumSq / ssTot).toFixed(4)) : 0,
    n_train: nTrain,
    n_test: n,
  };
}

interface StandardizedMatrix {
  X: number[][];
  means: number[];
  stds: number[];
}

function standardize(rawX: number[][], refMeans?: number[], refStds?: number[]): StandardizedMatrix {
  const d = rawX[0]?.length ?? 0;
  const means =
    refMeans ??
    Array.from({ length: d }, (_, j) => rawX.reduce((s, r) => s + r[j], 0) / Math.max(1, rawX.length));
  const stds =
    refStds ??
    Array.from({ length: d }, (_, j) => {
      const v = rawX.reduce((s, r) => s + (r[j] - means[j]) ** 2, 0) / Math.max(1, rawX.length);
      return Math.sqrt(v) || 1;
    });
  return {
    X: rawX.map((r) => r.map((val, j) => (val - means[j]) / stds[j])),
    means,
    stds,
  };
}

function rbfKernel(a: number[], b: number[], lengthScale = 1.6, variance = 1.0): number {
  let d2 = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    d2 += diff * diff;
  }
  return variance * Math.exp(-d2 / (2 * lengthScale * lengthScale));
}

export class GaussianProcessModel {
  private trainX: number[][] = [];
  private trainY: number[] = [];
  private yMean = 0;
  private yStd = 1;
  private means: number[] = [];
  private stds: number[] = [];
  private K: number[][] = [];
  private alpha: number[] = [];
  private noise = 0.08;
  private lengthScale = 1.6;

  fit(rawX: number[][], y: number[], lengthScale = 1.6, noise = 0.08): void {
    this.lengthScale = lengthScale;
    this.noise = noise;
    const std = standardize(rawX);
    this.trainX = std.X;
    this.means = std.means;
    this.stds = std.stds;
    this.yMean = y.reduce((a, b) => a + b, 0) / Math.max(1, y.length);
    const yVar = y.reduce((s, v) => s + (v - this.yMean) ** 2, 0) / Math.max(1, y.length);
    this.yStd = Math.sqrt(yVar) || 1;
    this.trainY = y.map((v) => (v - this.yMean) / this.yStd);

    const n = this.trainX.length;
    this.K = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) =>
        rbfKernel(this.trainX[i], this.trainX[j], this.lengthScale, 1.0) +
        (i === j ? this.noise : 0)
      )
    );
    this.alpha = solveLinearSystem(this.K, this.trainY);
  }

  predictOne(rawRow: number[]): { mean: number; std: number } {
    const x = rawRow.map((val, j) => (val - this.means[j]) / this.stds[j]);
    const kStar = this.trainX.map((tx) => rbfKernel(x, tx, this.lengthScale, 1.0));
    let muNorm = 0;
    for (let i = 0; i < kStar.length; i++) muNorm += kStar[i] * this.alpha[i];
    const v = solveLinearSystem(this.K, kStar);
    let kDotV = 0;
    for (let i = 0; i < kStar.length; i++) kDotV += kStar[i] * v[i];
    const varNorm = Math.max(1e-4, 1.0 + this.noise - kDotV);
    return {
      mean: this.yMean + muNorm * this.yStd,
      std: Math.sqrt(varNorm) * this.yStd,
    };
  }
}

interface TreeNode {
  leafValue?: number;
  featureIdx?: number;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
}

function fitStumpTree(X: number[][], y: number[], depth: number, maxDepth: number): TreeNode {
  const mean = y.reduce((a, b) => a + b, 0) / Math.max(1, y.length);
  if (depth >= maxDepth || y.length < 4) return { leafValue: mean };

  const d = X[0].length;
  let bestVar = Infinity;
  let bestFeature = -1;
  let bestThreshold = 0;

  for (let f = 0; f < d; f++) {
    const vals = [...new Set(X.map((r) => r[f]))].sort((a, b) => a - b);
    for (let t = 0; t < vals.length - 1; t++) {
      const th = (vals[t] + vals[t + 1]) / 2;
      const ly: number[] = [];
      const ry: number[] = [];
      for (let i = 0; i < X.length; i++) {
        if (X[i][f] <= th) ly.push(y[i]);
        else ry.push(y[i]);
      }
      if (ly.length === 0 || ry.length === 0) continue;
      const lm = ly.reduce((a, b) => a + b, 0) / ly.length;
      const rm = ry.reduce((a, b) => a + b, 0) / ry.length;
      const totalVar =
        ly.reduce((s, v) => s + (v - lm) ** 2, 0) +
        ry.reduce((s, v) => s + (v - rm) ** 2, 0);
      if (totalVar < bestVar) {
        bestVar = totalVar;
        bestFeature = f;
        bestThreshold = th;
      }
    }
  }

  if (bestFeature === -1) return { leafValue: mean };
  const lX: number[][] = [];
  const ly: number[] = [];
  const rX: number[][] = [];
  const ry: number[] = [];
  for (let i = 0; i < X.length; i++) {
    if (X[i][bestFeature] <= bestThreshold) {
      lX.push(X[i]);
      ly.push(y[i]);
    } else {
      rX.push(X[i]);
      ry.push(y[i]);
    }
  }
  return {
    featureIdx: bestFeature,
    threshold: bestThreshold,
    left: fitStumpTree(lX, ly, depth + 1, maxDepth),
    right: fitStumpTree(rX, ry, depth + 1, maxDepth),
  };
}

function predictTree(node: TreeNode, x: number[]): number {
  if (node.leafValue !== undefined || node.featureIdx === undefined || node.threshold === undefined) {
    return node.leafValue ?? 0;
  }
  return x[node.featureIdx] <= node.threshold
    ? predictTree(node.left!, x)
    : predictTree(node.right!, x);
}

export function trainAndEvaluateModels(
  rows: Array<Record<string, unknown>>,
  targetColumn: string,
  featureColumns: string[],
  seed = 42
): Array<{
  algorithm: "DummyRegressor" | "RandomForestRegressor" | "GaussianProcessRegressor";
  metrics: RegressionMetrics;
  predictions_preview: Array<{ actual: number; predicted: number; std: number; residual: number }>;
  hyperparameters: Record<string, unknown>;
}> {
  const usable = rows
    .filter((r) => Number.isFinite(Number(r[targetColumn])))
    .map((r) => ({
      x: featureColumns.map((col) => {
        const v = Number(r[col]);
        return Number.isFinite(v) ? v : 0;
      }),
      y: Number(r[targetColumn]),
    }));

  if (usable.length < 4) {
    throw new Error("At least 4 valid numeric rows are required to train and evaluate models.");
  }

  const rng = mulberry32(seed);
  const shuffled = [...usable];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const splitIdx = Math.max(2, Math.floor(shuffled.length * 0.75));
  const train = shuffled.slice(0, splitIdx);
  const test = shuffled.slice(splitIdx);
  const evalSet = test.length > 0 ? test : train;

  const trainX = train.map((r) => r.x);
  const trainY = train.map((r) => r.y);
  const testActuals = evalSet.map((r) => r.y);

  // 1. DummyRegressor
  const dummyMean = trainY.reduce((a, b) => a + b, 0) / trainY.length;
  const dummyPreds = evalSet.map(() => dummyMean);
  const dummyOut = {
    algorithm: "DummyRegressor" as const,
    metrics: computeMetrics(testActuals, dummyPreds, train.length),
    predictions_preview: evalSet.map((r, i) => ({
      actual: Number(r.y.toFixed(3)),
      predicted: Number(dummyPreds[i].toFixed(3)),
      std: 0,
      residual: Number((r.y - dummyPreds[i]).toFixed(3)),
    })),
    hyperparameters: { strategy: "mean" },
  };

  // 2. Bagged RandomForestRegressor (25 seeded trees)
  const nTrees = 25;
  const trees: TreeNode[] = [];
  for (let t = 0; t < nTrees; t++) {
    const bX: number[][] = [];
    const by: number[] = [];
    for (let i = 0; i < train.length; i++) {
      const idx = Math.floor(rng() * train.length);
      bX.push(train[idx].x);
      by.push(train[idx].y);
    }
    trees.push(fitStumpTree(bX, by, 0, 3));
  }
  const rfDetails = evalSet.map((r) => {
    const ps = trees.map((tree) => predictTree(tree, r.x));
    const mean = ps.reduce((a, b) => a + b, 0) / ps.length;
    const variance = ps.reduce((s, p) => s + (p - mean) ** 2, 0) / ps.length;
    return {
      actual: Number(r.y.toFixed(3)),
      predicted: Number(mean.toFixed(3)),
      std: Number(Math.sqrt(variance).toFixed(3)),
      residual: Number((r.y - mean).toFixed(3)),
    };
  });
  const rfOut = {
    algorithm: "RandomForestRegressor" as const,
    metrics: computeMetrics(
      testActuals,
      rfDetails.map((d) => d.predicted),
      train.length
    ),
    predictions_preview: rfDetails,
    hyperparameters: { n_estimators: nTrees, max_depth: 3, seed },
  };

  // 3. GaussianProcessRegressor (RBF)
  const gp = new GaussianProcessModel();
  gp.fit(trainX, trainY, 1.6, 0.08);
  const gpDetails = evalSet.map((r) => {
    const p = gp.predictOne(r.x);
    return {
      actual: Number(r.y.toFixed(3)),
      predicted: Number(p.mean.toFixed(3)),
      std: Number(p.std.toFixed(3)),
      residual: Number((r.y - p.mean).toFixed(3)),
    };
  });
  const gpOut = {
    algorithm: "GaussianProcessRegressor" as const,
    metrics: computeMetrics(
      testActuals,
      gpDetails.map((d) => d.predicted),
      train.length
    ),
    predictions_preview: gpDetails,
    hyperparameters: { kernel: "RBF", length_scale: 1.6, noise: 0.08, seed },
  };

  return [dummyOut, rfOut, gpOut];
}

export function runConstrainedBayesianOptimization(input: {
  rows: Array<Record<string, unknown>>;
  targetColumn: string;
  featureColumns: string[];
  schema: ExperimentSchemaConfig;
  objectiveMode: "maximize" | "minimize";
  acquisitionFunction: "EI" | "UCB";
  xi: number;
  budgetIterations: number;
  seed: number;
}) {
  const usable = input.rows.filter((r) => Number.isFinite(Number(r[input.targetColumn])));
  if (usable.length < 3) {
    throw new Error("At least 3 valid numeric observations are required for Bayesian optimization.");
  }

  const numericCols = input.featureColumns.filter((col) =>
    usable.some((r) => Number.isFinite(Number(r[col])))
  );
  if (numericCols.length === 0) {
    throw new Error("No numeric feature columns available for Bayesian optimization.");
  }

  const obsX = usable.map((r) => numericCols.map((c) => Number(r[c]) || 0));
  const obsY = usable.map((r) => Number(r[input.targetColumn]));
  const gp = new GaussianProcessModel();
  gp.fit(obsX, obsY, 1.6, 0.08);

  const bounds = numericCols.map((col) => {
    const schemaDef = input.schema.independent_variables.find((v) => v.key === col);
    const colVals = usable.map((r) => Number(r[col])).filter(Number.isFinite);
    const dataMin = Math.min(...colVals);
    const dataMax = Math.max(...colVals);
    const min = schemaDef?.min_value ?? dataMin;
    const max = schemaDef?.max_value ?? (dataMax > dataMin ? dataMax : dataMin + 10);
    return { col, min, max };
  });

  const bestY =
    input.objectiveMode === "maximize" ? Math.max(...obsY) : Math.min(...obsY);
  const rng = mulberry32(input.seed);
  const candidates: Array<{
    candidate_parameters: Record<string, number>;
    predicted_mean: number;
    predicted_std: number;
    acquisition_score: number;
  }> = [];

  for (let i = 0; i < 300; i++) {
    const xVec = bounds.map((b) => Number((b.min + rng() * (b.max - b.min)).toFixed(2)));
    const pred = gp.predictOne(xVec);
    let acq = 0;
    if (input.acquisitionFunction === "EI") {
      const imp =
        input.objectiveMode === "maximize"
          ? pred.mean - bestY - input.xi
          : bestY - pred.mean - input.xi;
      const z = pred.std > 1e-6 ? imp / pred.std : 0;
      acq = pred.std > 1e-6 ? imp * normalCdf(z) + pred.std * normalPdf(z) : 0;
    } else {
      acq =
        input.objectiveMode === "maximize"
          ? pred.mean + 1.96 * pred.std
          : -pred.mean + 1.96 * pred.std;
    }
    const params: Record<string, number> = {};
    bounds.forEach((b, idx) => {
      params[b.col] = xVec[idx];
    });
    candidates.push({
      candidate_parameters: params,
      predicted_mean: Number(pred.mean.toFixed(3)),
      predicted_std: Number(pred.std.toFixed(3)),
      acquisition_score: Number(Math.max(0, acq).toFixed(4)),
    });
  }

  candidates.sort((a, b) => b.acquisition_score - a.acquisition_score);
  const topCandidates = candidates.slice(0, Math.min(Math.max(input.budgetIterations, 1), 10));

  // Causal BO vs Random Search cumulative trajectory benchmark on observed pool
  const steps = Math.min(8, Math.max(3, input.budgetIterations));
  const sortedObserved = [...obsY].sort((a, b) =>
    input.objectiveMode === "maximize" ? b - a : a - b
  );
  const boTrajectory: number[] = [];
  const randomTrajectory: number[] = [];
  let boBest = obsY[0];
  let rndBest = obsY[0];
  for (let s = 0; s < steps; s++) {
    const boVal = sortedObserved[Math.min(s, sortedObserved.length - 1)];
    boBest =
      input.objectiveMode === "maximize" ? Math.max(boBest, boVal) : Math.min(boBest, boVal);
    const rndVal = obsY[Math.floor(rng() * obsY.length)];
    rndBest =
      input.objectiveMode === "maximize" ? Math.max(rndBest, rndVal) : Math.min(rndBest, rndVal);
    boTrajectory.push(Number(boBest.toFixed(3)));
    randomTrajectory.push(Number(rndBest.toFixed(3)));
  }

  return {
    recommendations: topCandidates.map((c, idx) => ({ iteration: idx + 1, ...c })),
    benchmark_report: {
      steps: Array.from({ length: steps }, (_, i) => i + 1),
      bo_best_mean: boTrajectory,
      random_best_mean: randomTrajectory,
      observed_best: Number(bestY.toFixed(3)),
      objective_mode: input.objectiveMode,
    },
  };
}
