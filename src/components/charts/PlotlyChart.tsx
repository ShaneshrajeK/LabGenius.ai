// src/components/charts/PlotlyChart.tsx
import { useEffect, useRef, useState } from "react";
import type { PlotlyConfig, PlotlyLayout, PlotlyTrace } from "plotly.js-dist-min";
import { CHART_COLORS } from "../../lib/designTokens.ts";

interface PlotlyChartProps {
  data: PlotlyTrace[];
  layout?: PlotlyLayout;
  config?: PlotlyConfig;
  className?: string;
  height?: number;
  emptyLabel?: string;
}

export function PlotlyChart({
  data,
  layout,
  config,
  className = "",
  height = 280,
  emptyLabel = "No data points available yet.",
}: PlotlyChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || data.length === 0) return;

    let cancelled = false;
    let observer: ResizeObserver | null = null;
    let plotlyMod: typeof import("plotly.js-dist-min").default | null = null;

    void (async () => {
      try {
        const mod = await import("plotly.js-dist-min");
        if (cancelled || !containerRef.current) return;
        plotlyMod = mod.default ?? (mod as unknown as typeof import("plotly.js-dist-min").default);
        const mergedLayout: PlotlyLayout = {
          autosize: true,
          height,
          margin: { l: 52, r: 20, t: 28, b: 46 },
          paper_bgcolor: CHART_COLORS.paperBg,
          plot_bgcolor: CHART_COLORS.plotBg,
          font: {
            family: "'Inter', ui-sans-serif, system-ui, sans-serif",
            size: 12,
            color: CHART_COLORS.axisText,
          },
          legend: { orientation: "h", y: -0.26 },
          ...layout,
          xaxis: {
            gridcolor: CHART_COLORS.gridColor,
            zerolinecolor: CHART_COLORS.zeroLineColor,
            linecolor: CHART_COLORS.zeroLineColor,
            ...(layout?.xaxis ?? {}),
          },
          yaxis: {
            gridcolor: CHART_COLORS.gridColor,
            zerolinecolor: CHART_COLORS.zeroLineColor,
            linecolor: CHART_COLORS.zeroLineColor,
            ...(layout?.yaxis ?? {}),
          },
        };
        const mergedConfig: PlotlyConfig = {
          responsive: true,
          displaylogo: false,
          modeBarButtonsToRemove: ["lasso2d", "select2d"],
          ...config,
        };
        await plotlyMod.react(containerRef.current, data, mergedLayout, mergedConfig);
        if (typeof ResizeObserver !== "undefined") {
          observer = new ResizeObserver(() => {
            if (containerRef.current && plotlyMod?.Plots?.resize) {
              plotlyMod.Plots.resize(containerRef.current);
            }
          });
          observer.observe(containerRef.current);
        }
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (plotlyMod && el) {
        try {
          plotlyMod.purge(el);
        } catch {
          // Ignore purge errors on unmount
        }
      }
    };
  }, [data, layout, config, height]);

  if (data.length === 0) {
    return (
      <div
        style={{ height }}
        className={`flex items-center justify-center rounded-[var(--lg-radius-sm)] border border-dashed border-[var(--lg-border-default)] bg-[var(--lg-surface-panel-subtle)] text-xs text-[var(--lg-text-muted)] ${className}`}
      >
        {emptyLabel}
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div
        style={{ height }}
        className={`flex items-center justify-center rounded-[var(--lg-radius-sm)] border border-[var(--lg-warning-border)] bg-[var(--lg-warning-bg)] text-xs text-[var(--lg-warning-text)] ${className}`}
      >
        Interactive chart renderer unavailable in this browser session.
      </div>
    );
  }

  return <div ref={containerRef} className={`w-full ${className}`} style={{ minHeight: height }} />;
}
