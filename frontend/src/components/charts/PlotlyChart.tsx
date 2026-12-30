"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PlotlyConfig, PlotlyLayout, PlotlyTrace } from "plotly.js-dist-min";

interface PlotlyChartProps {
  title: string;
  data: PlotlyTrace[];
  layout?: PlotlyLayout;
  config?: PlotlyConfig;
  height?: number;
  emptyMessage?: string;
  fallback?: ReactNode;
  testId?: string;
}

export function PlotlyChart({
  title,
  data,
  layout,
  config,
  height = 260,
  emptyMessage = "No chart data available yet.",
  fallback,
  testId,
}: PlotlyChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    data.length === 0 ? "ready" : "loading"
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el || data.length === 0) {
      setStatus("ready");
      return;
    }

    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let plotlyModule: typeof import("plotly.js-dist-min").default | null = null;

    async function renderChart() {
      try {
        const mod = await import("plotly.js-dist-min");
        if (cancelled || !containerRef.current) return;
        plotlyModule = mod.default;
        const mergedLayout: PlotlyLayout = {
          autosize: true,
          height,
          margin: { l: 48, r: 18, t: 28, b: 42 },
          paper_bgcolor: "#FFFFFF",
          plot_bgcolor: "#FFFFFF",
          font: {
            family: "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif",
            size: 11,
            color: "#334155",
          },
          legend: {
            orientation: "h",
            y: 1.15,
            x: 0,
            font: { size: 10 },
          },
          ...layout,
        };
        const mergedConfig: PlotlyConfig = {
          responsive: true,
          displaylogo: false,
          displayModeBar: "hover",
          modeBarButtonsToRemove: ["lasso2d", "select2d"],
          ...config,
        };
        await plotlyModule.react(containerRef.current, data, mergedLayout, mergedConfig);
        if (!cancelled) {
          setStatus("ready");
        }

        if (typeof ResizeObserver !== "undefined" && containerRef.current) {
          resizeObserver = new ResizeObserver(() => {
            if (containerRef.current && plotlyModule?.Plots?.resize) {
              plotlyModule.Plots.resize(containerRef.current);
            }
          });
          resizeObserver.observe(containerRef.current);
        }
      } catch {
        if (!cancelled) {
          setStatus("error");
        }
      }
    }

    setStatus("loading");
    void renderChart();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (el && plotlyModule?.purge) {
        plotlyModule.purge(el);
      }
    };
  }, [config, data, height, layout]);

  if (data.length === 0) {
    return (
      <div
        data-testid={testId}
        className="flex items-center justify-center rounded-md border border-dashed border-slate-200 bg-slate-50/70 p-6 text-xs text-slate-500"
        style={{ minHeight: `${height}px` }}
      >
        {emptyMessage}
      </div>
    );
  }

  return (
    <div data-testid={testId} className="w-full space-y-1">
      <div className="flex items-center justify-between px-1">
        <span className="text-[11px] font-medium text-slate-700">{title}</span>
        <span className="font-mono text-[10px] text-slate-400">
          {status === "loading" ? "Rendering Plotly..." : status === "error" ? "Fallback view" : "Plotly.js"}
        </span>
      </div>
      {status === "error" && fallback ? (
        <div className="w-full">{fallback}</div>
      ) : (
        <div
          ref={containerRef}
          aria-label={title}
          className="w-full bg-white"
          style={{ minHeight: `${height}px` }}
        />
      )}
    </div>
  );
}
