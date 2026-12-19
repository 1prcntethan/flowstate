import styles from "./NavBarBottom.module.css";
import type { Page } from "../App";

type Props = {
  nav: (page: Page) => void;
  current: Page;
};

// V1 hides Collection. Flip this to show the tab again.
const SHOW_COLLECTION = false;

export default function NavBarBottom({ nav, current }: Props) {
  return (
    <nav className={styles.nav} aria-label="Main">
      <button
        type="button"
        className={current === "dashboard" ? `${styles.item} ${styles.itemActive}` : styles.item}
        aria-current={current === "dashboard" ? "page" : undefined}
        onClick={() => nav("dashboard")}
      >
        <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M4 11.5 12 4l8 7.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        </svg>
        <span>Dashboard</span>
      </button>
      <button
        type="button"
        className={`${styles.item} ${styles.itemDisabled}`}
        aria-disabled="true"
        title="Coming soon"
        onClick={(event) => event.preventDefault()}
      >
        <img className={styles.icon} src="/trophy.svg" alt="" />
        <span>Leaderboard</span>
        <span className={styles.soon}>Coming soon</span>
      </button>
      {SHOW_COLLECTION && (
        <button type="button" className={styles.item} onClick={() => undefined}>
          <img className={styles.icon} src="/collection.svg" alt="" />
          <span>Collection</span>
        </button>
      )}
      <button
        type="button"
        className={current === "history" ? `${styles.item} ${styles.itemActive}` : styles.item}
        aria-current={current === "history" ? "page" : undefined}
        onClick={() => nav("history")}
      >
        <img className={styles.icon} src="/history.svg" alt="" />
        <span>History</span>
      </button>
      <button
        type="button"
        className={current === "settings" ? `${styles.item} ${styles.itemActive}` : styles.item}
        aria-current={current === "settings" ? "page" : undefined}
        onClick={() => nav("settings")}
      >
        <img className={styles.icon} src="/settings.svg" alt="" />
        <span>Settings</span>
      </button>
    </nav>
  );
}
