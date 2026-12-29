import { useEffect, useMemo, useRef, useState } from "react";
import { buildYearHeatmap, heatmapTooltip, type HeatmapSession } from "../heatmap";
import styles from "./MonthHeatmap.module.css";

const WEEKDAY_LABELS = ["", "Mon", "", "Wed", "", "Fri", ""];

const LEGEND_LEVELS = [
  { level: 0, label: "No focus data" },
  { level: 1, label: "Below 60%" },
  { level: 2, label: "60–74%" },
  { level: 3, label: "75–89%" },
  { level: 4, label: "90–100%" },
] as const;

type Props = {
  sessions: HeatmapSession[];
  now?: Date;
  fillSweep?: boolean;
};

export default function MonthHeatmap({ sessions, now, fillSweep = false }: Props) {
  const heatmap = useMemo(() => buildYearHeatmap(sessions, now ?? new Date()), [sessions, now]);
  const [hover, setHover] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Start scrolled to the right so the most recent weeks are visible.
  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollLeft = element.scrollWidth;
  }, [heatmap]);

  const monthByColumn = new Map(heatmap.monthLabels.map((item) => [item.column, item.label]));

  return (
    <section className={`${styles.card} ${fillSweep ? styles.fillSweep : ""}`} aria-label="Yearly focus heatmap">
      <div className={styles.head}>
        <h2 className={styles.title}>Yearly Focus Heatmap</h2>
        <span className={styles.range}>{heatmap.label}</span>
      </div>
      <div className={styles.scroll} ref={scrollRef}>
        <div className={styles.chart}>
          <div className={styles.months} aria-hidden="true">
            <span className={styles.weekdaySpacer} />
            {heatmap.weeks.map((_, columnIndex) => (
              <span key={`month-${columnIndex}`} className={styles.monthLabel}>
                {monthByColumn.get(columnIndex) ?? ""}
              </span>
            ))}
          </div>
          <div className={styles.body}>
            <div className={styles.weekdays} aria-hidden="true">
              {WEEKDAY_LABELS.map((label, index) => (
                <span key={`weekday-${index}`}>{label}</span>
              ))}
            </div>
            <div className={styles.grid}>
              {heatmap.weeks.map((week, weekIndex) => (
                <div key={`week-${weekIndex}`} className={styles.week}>
                  {week.map((day) =>
                    day.inRange ? (
                      <button
                        key={day.key}
                        type="button"
                        className={`${styles.cell} ${styles[`level${day.intensity}`]}`}
                        style={fillSweep ? { animationDelay: `${0.38 + weekIndex * 0.018}s` } : undefined}
                        title={heatmapTooltip(day)}
                        aria-label={heatmapTooltip(day)}
                        onMouseEnter={() => setHover(heatmapTooltip(day))}
                        onMouseLeave={() => setHover(null)}
                        onFocus={() => setHover(heatmapTooltip(day))}
                        onBlur={() => setHover(null)}
                      />
                    ) : (
                      <span key={day.key} className={styles.pad} />
                    ),
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className={styles.footer}>
        <p className={styles.tooltip}>{hover ?? "Hover a day to see focus, study time, and sessions."}</p>
        <div className={styles.legend} aria-label="Focus score legend">
          <span>Less focused</span>
          {LEGEND_LEVELS.map((item) => (
            <span
              key={item.level}
              className={`${styles.legendSwatch} ${styles[`level${item.level}`]}`}
              title={item.label}
            />
          ))}
          <span>More focused</span>
        </div>
      </div>
    </section>
  );
}