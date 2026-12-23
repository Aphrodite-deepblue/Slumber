import { useEffect, useRef } from "react";
import * as echarts from "echarts";

export interface EChartBoxProps {
  option: echarts.EChartsOption;
  height?: number | string;
  className?: string;
  theme?: "dark" | "light";
}

export default function EChartBox({
  option,
  height = 260,
  className = "",
  theme = "dark",
}: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el, undefined, { renderer: "canvas" });
    chartRef.current = instance;

    let rafId: number | null = null;
    const observer = new ResizeObserver(() => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      rafId = requestAnimationFrame(() => {
        if (chartRef.current && !chartRef.current.isDisposed()) {
          chartRef.current.resize();
        }
      });
    });

    observer.observe(el);

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      observer.disconnect();
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.dispose();
      }
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = chartRef.current;
    if (!instance || instance.isDisposed()) return;

    instance.setOption(
      {
        backgroundColor: "transparent",
        ...option,
      },
      {
        notMerge: true,
        lazyUpdate: true,
      },
    );
  }, [option, theme]);

  const resolvedHeight =
    typeof height === "number" ? `${height}px` : height;

  return (
    <div
      ref={containerRef}
      className={`w-full ${className}`}
      style={{ height: resolvedHeight }}
    />
  );
}
