import styles from "./StillStudyingPrompt.module.css";

type Props = {
  onConfirm: () => void;
};

export default function StillStudyingPrompt({ onConfirm }: Props) {
  return (
    <div className={styles.backdrop}>
      <div className={styles.modal} role="dialog" aria-labelledby="still-studying-title">
        <h2 id="still-studying-title" className={styles.title}>
          Still studying?
        </h2>
        <p className={styles.body}>No keyboard or mouse for 5 minutes.</p>
        <button className={styles.confirmBtn} onClick={onConfirm}>
          Still studying
        </button>
      </div>
    </div>
  );
}
