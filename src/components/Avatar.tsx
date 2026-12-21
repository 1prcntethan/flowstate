import { useEffect, useState } from "react";
import { avatarInitials } from "../avatarCrop";
import styles from "./Avatar.module.css";

type Props = {
  name: string;
  src?: string | null;
  size?: number;
};

export default function Avatar({ name, src, size = 40 }: Props) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  const showPhoto = Boolean(src) && !failed;
  const label = name.trim() || "Profile";

  return (
    <span
      className={styles.avatar}
      style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.36)) }}
      aria-hidden={showPhoto ? undefined : true}
    >
      {showPhoto ? (
        <img
          className={styles.photo}
          src={src ?? ""}
          alt=""
          width={size}
          height={size}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className={styles.initials}>{avatarInitials(label)}</span>
      )}
    </span>
  );
}
