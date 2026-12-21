import styles from "./DashboardStatCard.module.css";

type Props = {
  statName: string;
  statValue: string;
  onViewDetails: () => void;
};

export default function DashboardStatCard({ statName, statValue, onViewDetails }: Props) {
  return (
    <div className={styles.card}>
      <span>{statName}</span>
      <span className={styles.statValue}>{statValue}</span>
      <span className={styles.divider}></span>
      <button type="button" className={styles.viewDetails} onClick={onViewDetails}>
        <span>View Details</span>
        <span>&gt;</span>
      </button>
    </div>
  );
}
