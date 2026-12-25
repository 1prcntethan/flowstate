import { useRef, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import Avatar from "../components/Avatar";
import AvatarCropModal from "../components/AvatarCropModal";
import UsernameClaim from "../components/UsernameClaim";
import { addSubject } from "../todos";
import styles from "./ProfileSetup.module.css";

const SUBJECTS = ["Math", "Science", "CS", "English", "History", "Language"];
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

type Props = { onFinish: () => void };

export default function ProfileSetup({ onFinish }: Props) {
  const { user, refreshProfile, applyAvatarUrl } = useAuth();
  const [selected, setSelected] = useState<string[]>([]);
  const [claimed, setClaimed] = useState(Boolean(user?.username));
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(user?.avatarUrl ?? null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const toggle = (subject: string) =>
    setSelected((prev) => {
      if (prev.includes(subject)) return prev.filter((item) => item !== subject);
      const result = addSubject(prev, subject);
      return result.ok ? result.subjects : prev;
    });

  const onPickPhoto = (file: File | undefined) => {
    if (!file) return;
    if (!PHOTO_TYPES.has(file.type)) {
      setSaveError("Choose a JPG, PNG, WebP, or GIF photo.");
      return;
    }
    setSaveError(null);
    setCropFile(file);
  };

  const saveCroppedAvatar = async (bytes: ArrayBuffer) => {
    const result = await window.electronAPI.saveAvatar(bytes);
    if (!result.ok) throw new Error(result.error ?? "Could not save the photo.");
    const nextUrl =
      typeof result.profile?.avatarUrl === "string" && result.profile.avatarUrl.startsWith("https://")
        ? result.profile.avatarUrl
        : null;
    applyAvatarUrl(nextUrl);
    setPhotoPreview(nextUrl);
    setCropFile(null);
  };

  const handleFinish = async () => {
    if (!user) return;
    if (!claimed && !user.username) {
      setSaveError("Claim a username to continue.");
      return;
    }
    if (selected.length === 0) {
      setSaveError("Pick at least one subject to continue.");
      return;
    }
    setIsSaving(true);
    setSaveError(null);
    try {
      const subjectsSaved = await window.electronAPI.updateUserSubjects(selected);
      if (!subjectsSaved.ok) throw new Error(subjectsSaved.error);
      await refreshProfile();
      onFinish();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Couldn't save your profile. Check your connection and try again.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="page">
      <div className={styles.container}>
        <h1 className={styles.title}>Set up your profile</h1>
        <p className={styles.lead}>This is how friends see you on Social. You can change it later in Settings.</p>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className={styles.hiddenInput}
          onChange={(event) => {
            onPickPhoto(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <button className={styles.photoBtn} type="button" onClick={() => fileInputRef.current?.click()}>
          {photoPreview ? (
            <img src={photoPreview} className={styles.photoPreview} alt="" />
          ) : (
            <Avatar name={user?.username ?? user?.name ?? "You"} src={null} size={88} />
          )}
        </button>
        <p className={styles.photoLabel}>Add a photo</p>

        <div className={styles.claimWrap}>
          <UsernameClaim
            currentUsername={user?.username ?? null}
            onClaimed={async () => {
              setClaimed(true);
              await refreshProfile();
            }}
          />
        </div>

        <p className={styles.label}>DEFAULT SUBJECTS</p>
        <div className={styles.chips}>
          {SUBJECTS.map((subject) => (
            <button
              key={subject}
              type="button"
              className={selected.includes(subject) ? styles.chipActive : styles.chip}
              onClick={() => toggle(subject)}
            >
              {subject}
            </button>
          ))}
        </div>
        <p className={styles.helper}>These names tag your sessions. You can edit them later.</p>

        {saveError && <p className={styles.errorText}>{saveError}</p>}
        <button
          className={styles.finishBtn}
          onClick={() => void handleFinish()}
          disabled={(!claimed && !user?.username) || selected.length === 0 || isSaving}
        >
          {isSaving ? "Saving..." : "Go to dashboard →"}
        </button>
      </div>

      {cropFile && (
        <AvatarCropModal file={cropFile} onCancel={() => setCropFile(null)} onSave={saveCroppedAvatar} />
      )}
    </div>
  );
}
