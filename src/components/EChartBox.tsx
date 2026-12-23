import { useEffect, useRef } from "react";
import * as echarts from "echarts";

export interface EChartBoxProps {
  option: echarts.EChartsOption;
  height?: number | string;
  className?: string;
  theme?: "dark" | "light";
  /** 实时高频流式折线可设为 false，避免每次采样全图清空重绘闪烁 */
  notMerge?: boolean;
}

export default function EChartBox({
  option,
  height = 260,
  className = "",
  theme = "dark",
  notMerge = true,
}: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el, undefined, { renderer: "canvas" });
    chartRef.current = instance;

    let rafId: number | null = null;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height: h } = entry.contentRect;
      // 保活隐藏态 (display: none) 尺寸为 0 时跳过 resize，避免 ECharts 塌陷
      if (width <= 0 || h <= 0) return;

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
        notMerge,
        lazyUpdate: true,
      },
    );
  }, [option, theme, notMerge]);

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
