import Avatar from "./Avatar";
import styles from "./NavBarTop.module.css";

type Props = {
  currentCoins: number;
  streak: number;
  userName: string;
  avatarUrl?: string | null;
};

export default function NavBarTop({ currentCoins, streak, userName, avatarUrl }: Props) {
  return (
    <nav className={styles.nav}>
      <div className={styles.left}>
        <span>{streak} day streak</span>
        <span className={styles.ssDivider}></span>
        <span>{currentCoins} coins</span>
      </div>
      <div className={styles.right}>
        <Avatar name={userName} src={avatarUrl} size={36} />
        <span>{userName}</span>
      </div>
    </nav>
  );
}