import styles from "./Skeleton.module.css";

type Props = {
  height: number;
  width?: number | string;
  radius?: number;
  className?: string;
};

export default function Skeleton({ height, width = "100%", radius = 12, className }: Props) {
  return (
    <div
      className={className ? `${styles.bone} ${className}` : styles.bone}
      style={{ height, width, borderRadius: radius }}
      aria-hidden="true"
    />
  );
}
