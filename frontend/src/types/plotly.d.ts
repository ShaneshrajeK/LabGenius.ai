declare module "plotly.js-dist-min" {
  export interface PlotlyTrace {
    type?: string;
    mode?: string;
    name?: string;
    x?: Array<number | string>;
    y?: Array<number | string>;
    text?: string[];
    fill?: string;
    fillcolor?: string;
    hoverinfo?: string;
    showlegend?: boolean;
    line?: Record<string, unknown>;
    marker?: Record<string, unknown>;
    error_y?: Record<string, unknown>;
    xbins?: Record<string, unknown>;
    [key: string]: unknown;
  }

  export interface PlotlyLayout {
    title?: string | Record<string, unknown>;
    xaxis?: Record<string, unknown>;
    yaxis?: Record<string, unknown>;
    margin?: Record<string, number>;
    paper_bgcolor?: string;
    plot_bgcolor?: string;
    font?: Record<string, unknown>;
    legend?: Record<string, unknown>;
    showlegend?: boolean;
    autosize?: boolean;
    height?: number;
    hovermode?: string;
    [key: string]: unknown;
  }

  export interface PlotlyConfig {
    responsive?: boolean;
    displayModeBar?: boolean | "hover";
    displaylogo?: boolean;
    modeBarButtonsToRemove?: string[];
    [key: string]: unknown;
  }

  const Plotly: {
    newPlot: (
      root: HTMLElement,
      data: PlotlyTrace[],
      layout?: PlotlyLayout,
      config?: PlotlyConfig
    ) => Promise<HTMLElement>;
    react: (
      root: HTMLElement,
      data: PlotlyTrace[],
      layout?: PlotlyLayout,
      config?: PlotlyConfig
    ) => Promise<HTMLElement>;
    purge: (root: HTMLElement) => void;
    Plots?: {
      resize: (root: HTMLElement) => void;
    };
  };

  export default Plotly;
}
