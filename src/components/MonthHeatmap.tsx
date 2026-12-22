import { useMemo, useState } from "react";
import { buildMonthHeatmap, heatmapTooltip, type HeatmapSession } from "../heatmap";
import styles from "./MonthHeatmap.module.css";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type Props = {
  sessions: HeatmapSession[];
  now?: Date;
};

export default function MonthHeatmap({ sessions, now }: Props) {
  const heatmap = useMemo(() => buildMonthHeatmap(sessions, now ?? new Date()), [sessions, now]);
  const [hover, setHover] = useState<string | null>(null);

  return (
    <section className={styles.card} aria-label="Monthly study heatmap">
      <div className={styles.head}>
        <h2 className={styles.title}>Monthly Study Heatmap</h2>
        <span className={styles.month}>{heatmap.label}</span>
      </div>
      <div className={styles.weekdays}>
        {WEEKDAYS.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <div className={styles.grid}>
        {heatmap.weeks.map((week, weekIndex) => (
          <div key={`week-${weekIndex}`} className={styles.week}>
            {week.map((day) =>
              day.inMonth ? (
                <button
                  key={day.key}
                  type="button"
                  className={`${styles.cell} ${styles[`level${day.intensity}`]}`}
                  title={heatmapTooltip(day)}
                  aria-label={heatmapTooltip(day)}
                  onMouseEnter={() => setHover(heatmapTooltip(day))}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(heatmapTooltip(day))}
                  onBlur={() => setHover(null)}
                >
                  {day.day}
                </button>
              ) : (
                <span key={day.key} className={styles.pad} />
              ),
            )}
          </div>
        ))}
      </div>
      <p className={styles.tooltip}>{hover ?? "Hover a day to see minutes and sessions."}</p>
    </section>
  );
}
