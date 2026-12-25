import { useMemo, useState } from "react";
import {
  squadSeriesDaysWithData,
  squadTrendDaysWithData,
  squadTrendTooltip,
  squadTrendValue,
  type SquadMemberTrendSeries,
  type SquadTrendMetric,
  type SquadTrendPoint,
} from "../squadAnalytics";
import styles from "./SquadTrendChart.module.css";
import chartStyles from "./TrendChart.module.css";

type Props = {
  points: SquadTrendPoint[];
  series?: SquadMemberTrendSeries[];
  metric: SquadTrendMetric;
};

const WIDTH = 640;
const HEIGHT = 220;
const PAD = { top: 16, right: 16, bottom: 32, left: 40 };
const SERIES_CLASS = ["series0", "series1", "series2", "series3", "series4", "series5"] as const;

function yMax(values: number[], metric: SquadTrendMetric): number {
  if (metric !== "hours") return 100;
  const peak = Math.max(0, ...values);
  if (peak <= 0) return 30;
  const step = peak <= 60 ? 15 : peak <= 180 ? 30 : 60;
  return Math.ceil(peak / step) * step;
}

function xLabel(key: string): string {
  return key.slice(5);
}

function seriesClass(index: number): string {
  return styles[SERIES_CLASS[index % SERIES_CLASS.length]];
}

export default function SquadTrendChart({ points, series, metric }: Props) {
  const [hover, setHover] = useState<{ seriesId: string; index: number } | null>(null);
  const individual = Boolean(series && series.length > 0);
  const plottedSeries = useMemo(() => {
    if (!individual || !series) {
      const plotted =
        metric === "hours"
          ? points.map((point, index) => ({ point, index, value: point.minutes }))
          : points
              .map((point, index) => ({ point, index, value: squadTrendValue(point, metric) }))
              .filter((item): item is { point: SquadTrendPoint; index: number; value: number } => item.value !== null);
      return [{ id: "squad", label: "Squad", points, plotted }];
    }
    return series.map((row) => {
      const plotted =
        metric === "hours"
          ? row.points.map((point, index) => ({ point, index, value: point.minutes }))
          : row.points
              .map((point, index) => ({ point, index, value: squadTrendValue(point, metric) }))
              .filter((item): item is { point: SquadTrendPoint; index: number; value: number } => item.value !== null);
      return { id: row.id, label: row.label, points: row.points, plotted };
    });
  }, [individual, series, points, metric]);

  const keys = points.length > 0 ? points : series?.[0]?.points ?? [];
  const enoughDays = individual
    ? squadSeriesDaysWithData(series ?? []) >= 1
    : squadTrendDaysWithData(points) >= 1;

  if (!enoughDays) {
    return <div className={chartStyles.empty}>No study time in this window yet.</div>;
  }

  const maxY = yMax(
    plottedSeries.flatMap((row) => row.plotted.map((item) => item.value)),
    metric,
  );
  const innerW = WIDTH - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const xFor = (index: number) =>
    PAD.left + (keys.length <= 1 ? innerW / 2 : (index / (keys.length - 1)) * innerW);
  const yFor = (value: number) => PAD.top + innerH - (Math.max(0, value) / maxY) * innerH;
  const ticks = [0, 0.5, 1].map((ratio) => Math.round(maxY * ratio));
  const labelIndexes =
    keys.length <= 7 ? keys.map((_, index) => index) : [0, Math.floor((keys.length - 1) / 2), keys.length - 1];
  const activeSeries = hover ? plottedSeries.find((row) => row.id === hover.seriesId) : null;
  const activePoint = hover ? activeSeries?.plotted.find((item) => item.index === hover.index) : null;
  const tooltip =
    activeSeries && activePoint
      ? `${activeSeries.label} · ${squadTrendTooltip(activePoint.point, metric)}`
      : individual
        ? "Hover a line to see who it is and their value that day."
        : "Hover a point to see the date and exact value.";

  return (
    <div className={chartStyles.wrap}>
      <svg
        className={chartStyles.chart}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={individual ? "Squad member trend chart" : "Squad study trend chart"}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((tick) => {
          const y = yFor(tick);
          return (
            <g key={tick}>
              <line className={chartStyles.grid} x1={PAD.left} x2={WIDTH - PAD.right} y1={y} y2={y} />
              <text className={chartStyles.axis} x={PAD.left - 8} y={y + 4} textAnchor="end">
                {metric === "hours" ? `${tick}m` : `${tick}`}
              </text>
            </g>
          );
        })}
        {labelIndexes.map((index) => (
          <text
            key={keys[index]?.key ?? index}
            className={chartStyles.axis}
            x={xFor(index)}
            y={HEIGHT - 8}
            textAnchor="middle"
          >
            {keys[index] ? xLabel(keys[index].key) : ""}
          </text>
        ))}
        {plottedSeries.map((row, seriesIndex) => {
          const line = row.plotted.map((item) => `${xFor(item.index)},${yFor(item.value)}`).join(" ");
          const colorClass = individual ? seriesClass(seriesIndex) : chartStyles.line;
          return (
            <g key={row.id}>
              <polyline className={individual ? `${styles.line} ${colorClass}` : chartStyles.line} points={line} fill="none" />
              {row.plotted.map((item) => {
                const active = hover?.seriesId === row.id && hover.index === item.index;
                return (
                  <circle
                    key={`${row.id}-${item.point.key}`}
                    className={
                      individual
                        ? `${styles.dot} ${colorClass} ${active ? styles.dotActive : ""}`
                        : active
                          ? chartStyles.dotActive
                          : chartStyles.dot
                    }
                    cx={xFor(item.index)}
                    cy={yFor(item.value)}
                    r={active ? 5 : 3.5}
                    onMouseEnter={() => setHover({ seriesId: row.id, index: item.index })}
                    onFocus={() => setHover({ seriesId: row.id, index: item.index })}
                  >
                    <title>{`${row.label} · ${squadTrendTooltip(item.point, metric)}`}</title>
                  </circle>
                );
              })}
            </g>
          );
        })}
      </svg>
      {individual && (
        <div className={styles.legend} aria-label="Member lines">
          {plottedSeries.map((row, index) => (
            <span key={row.id} className={styles.legendItem}>
              <span className={`${styles.swatch} ${seriesClass(index)}`} />
              {row.label}
            </span>
          ))}
        </div>
      )}
      <p className={chartStyles.tooltip}>{tooltip}</p>
    </div>
  );
}
