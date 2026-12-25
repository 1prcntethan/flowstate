import { useMemo, useState } from "react";
import {
  trendDaysWithData,
  trendTooltip,
  trendValue,
  type TrendMetric,
  type TrendPoint,
} from "../historyAnalytics";
import styles from "./TrendChart.module.css";

type Props = {
  points: TrendPoint[];
  metric: TrendMetric;
};

const WIDTH = 640;
const HEIGHT = 220;
const PAD = { top: 16, right: 16, bottom: 32, left: 40 };

function yMax(points: TrendPoint[], metric: TrendMetric): number {
  if (metric === "time") {
    const peak = Math.max(0, ...points.map((point) => point.minutes));
    if (peak <= 0) return 30;
    const step = peak <= 60 ? 15 : peak <= 180 ? 30 : 60;
    return Math.ceil(peak / step) * step;
  }
  if (metric === "coins") {
    const peak = Math.max(0, ...points.map((point) => point.coins));
    if (peak <= 0) return 20;
    const step = peak <= 40 ? 10 : peak <= 100 ? 20 : 50;
    return Math.ceil(peak / step) * step;
  }
  return 100;
}

function xLabel(key: string): string {
  return key.slice(5);
}

export default function TrendChart({ points, metric }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const plotted = useMemo(() => {
    if (metric === "time" || metric === "coins") {
      return points.map((point, index) => ({
        point,
        index,
        value: metric === "time" ? point.minutes : point.coins,
      }));
    }
    return points
      .map((point, index) => ({ point, index, value: trendValue(point, metric) }))
      .filter((item): item is { point: TrendPoint; index: number; value: number } => item.value !== null);
  }, [points, metric]);

  if (trendDaysWithData(points) < 2) {
    return (
      <div className={styles.empty}>
        Need at least two study days in this window to draw a trend.
      </div>
    );
  }

  const maxY = yMax(points, metric);
  const innerW = WIDTH - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const xFor = (index: number) =>
    PAD.left + (points.length <= 1 ? innerW / 2 : (index / (points.length - 1)) * innerW);
  const yFor = (value: number) => PAD.top + innerH - (Math.max(0, value) / maxY) * innerH;
  const line = plotted.map((item) => `${xFor(item.index)},${yFor(item.value)}`).join(" ");
  const ticks = [0, 0.5, 1].map((ratio) => Math.round(maxY * ratio));
  const labelIndexes =
    points.length <= 7
      ? points.map((_, index) => index)
      : [0, Math.floor((points.length - 1) / 2), points.length - 1];
  const active = hover === null ? null : plotted.find((item) => item.index === hover) ?? plotted[0];

  return (
    <div className={styles.wrap}>
      <svg
        className={styles.chart}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label="Daily trend chart"
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((tick) => {
          const y = yFor(tick);
          return (
            <g key={tick}>
              <line className={styles.grid} x1={PAD.left} x2={WIDTH - PAD.right} y1={y} y2={y} />
              <text className={styles.axis} x={PAD.left - 8} y={y + 4} textAnchor="end">
                {metric === "time" ? `${tick}m` : metric === "coins" ? `${tick}` : `${tick}`}
              </text>
            </g>
          );
        })}
        {labelIndexes.map((index) => (
          <text
            key={points[index]?.key ?? index}
            className={styles.axis}
            x={xFor(index)}
            y={HEIGHT - 8}
            textAnchor="middle"
          >
            {points[index] ? xLabel(points[index].key) : ""}
          </text>
        ))}
        <polyline className={styles.line} points={line} fill="none" />
        {plotted.map((item) => (
          <circle
            key={item.point.key}
            className={hover === item.index ? styles.dotActive : styles.dot}
            cx={xFor(item.index)}
            cy={yFor(item.value)}
            r={hover === item.index ? 5 : 3.5}
            onMouseEnter={() => setHover(item.index)}
            onFocus={() => setHover(item.index)}
          >
            <title>{trendTooltip(item.point, metric)}</title>
          </circle>
        ))}
      </svg>
      <p className={styles.tooltip}>
        {active ? trendTooltip(active.point, metric) : "Hover a point to see the date and exact value."}
      </p>
    </div>
  );
}
