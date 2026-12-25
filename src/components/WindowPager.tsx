import styles from "./WindowPager.module.css";

type Props = {
  label: string;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  ariaLabel: string;
};

export default function WindowPager({ label, canPrev, canNext, onPrev, onNext, ariaLabel }: Props) {
  return (
    <div className={styles.pager} role="group" aria-label={ariaLabel}>
      <button type="button" className={styles.arrow} onClick={onPrev} disabled={!canPrev} aria-label="Previous window">
        ‹
      </button>
      <span className={styles.label}>{label}</span>
      <button type="button" className={styles.arrow} onClick={onNext} disabled={!canNext} aria-label="Next window">
        ›
      </button>
    </div>
  );
}
