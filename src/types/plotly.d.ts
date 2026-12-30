// src/types/plotly.d.ts
declare module "plotly.js-dist-min" {
  export type PlotlyTrace = Record<string, unknown>;
  export type PlotlyLayout = Record<string, unknown>;
  export type PlotlyConfig = Record<string, unknown>;

  const Plotly: {
    react: (
      root: HTMLElement,
      data: PlotlyTrace[],
      layout?: PlotlyLayout,
      config?: PlotlyConfig
    ) => Promise<void>;
    purge: (root: HTMLElement) => void;
    Plots?: {
      resize: (root: HTMLElement) => void;
    };
  };

  export default Plotly;
}
