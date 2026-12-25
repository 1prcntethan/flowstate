import type { CSSProperties } from "react";
import styles from "./SegmentedControl.module.css";

export type SegmentOption<T extends string> = {
  id: T;
  label: string;
};

type Props<T extends string> = {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  role?: "tablist" | "group";
};

export default function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  role = "tablist",
}: Props<T>) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.id === value),
  );
  const itemRole = role === "tablist" ? "tab" : undefined;

  return (
    <div
      className={styles.track}
      role={role}
      aria-label={ariaLabel}
      style={
        {
          "--count": options.length,
          "--index": index,
        } as CSSProperties
      }
    >
      <span className={styles.highlight} aria-hidden="true" />
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role={itemRole}
            aria-selected={role === "tablist" ? selected : undefined}
            aria-pressed={role === "group" ? selected : undefined}
            className={selected ? styles.optionActive : styles.option}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
