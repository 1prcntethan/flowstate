import { useMemo, useState } from "react";
import type { SubjectShare } from "../historyAnalytics";
import { formatStudyTime } from "../history";
import styles from "./SubjectDonut.module.css";

type Props = {
  shares: SubjectShare[];
  totalMinutes: number;
};

const COLORS = [
  "var(--pink)",
  "var(--orange-cream)",
  "var(--status-green)",
  "var(--status-amber)",
  "var(--pink-60)",
  "var(--orange-cream-60)",
  "var(--status-red-text)",
  "var(--pink-40)",
];

const SIZE = 196;
const RADIUS = 68;
const STROKE = 22;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export default function SubjectDonut({ shares, totalMinutes }: Props) {
  const [hover, setHover] = useState<string | null>(null);
  const slices = useMemo(() => {
    let offset = 0;
    return shares.map((share, index) => {
      const length = share.share * CIRCUMFERENCE;
      const slice = {
        ...share,
        color: COLORS[index % COLORS.length],
        dash: `${length} ${CIRCUMFERENCE - length}`,
        offset,
      };
      offset += length;
      return slice;
    });
  }, [shares]);

  const active = slices.find((slice) => slice.subject === hover) ?? null;

  if (shares.length === 0 || totalMinutes <= 0) {
    return (
      <div className={styles.empty}>
        No subject time in this window yet.
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.chartWrap}>
        <svg className={styles.chart} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label="Study time by subject">
          <circle
            className={styles.track}
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE}
          />
          {slices.map((slice) => (
            <circle
              key={slice.subject}
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke={slice.color}
              strokeWidth={hover === slice.subject ? STROKE + 4 : STROKE}
              strokeDasharray={slice.dash}
              strokeDashoffset={-slice.offset}
              strokeLinecap="butt"
              transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
              className={styles.slice}
              onMouseEnter={() => setHover(slice.subject)}
              onMouseLeave={() => setHover(null)}
            >
              <title>{`${slice.subject} · ${formatStudyTime(slice.minutes)} · ${Math.round(slice.share * 100)}%`}</title>
            </circle>
          ))}
        </svg>
        <div className={styles.center}>
          <strong>{formatStudyTime(active ? active.minutes : totalMinutes)}</strong>
          <span>{active ? active.subject : "Total"}</span>
        </div>
      </div>
      <ul className={styles.legend}>
        {slices.map((slice) => (
          <li key={slice.subject}>
            <button
              type="button"
              className={hover === slice.subject ? styles.legendActive : styles.legendItem}
              onMouseEnter={() => setHover(slice.subject)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(slice.subject)}
              onBlur={() => setHover(null)}
            >
              <span className={styles.swatch} style={{ background: slice.color }} />
              <span className={styles.legendName}>{slice.subject}</span>
              <span className={styles.legendValue}>
                {formatStudyTime(slice.minutes)} · {Math.round(slice.share * 100)}%
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className={styles.tooltip}>
        {active
          ? `${active.subject} · ${formatStudyTime(active.minutes)} · ${Math.round(active.share * 100)}%`
          : "Hover a slice or subject to see its share."}
      </p>
    </div>
  );
}
