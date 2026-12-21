import { useCallback, useEffect, useMemo, useState } from "react";
import type { User } from "../types";
import NavBarTop from "../components/NavBarTop";
import Skeleton from "../components/Skeleton";
import { useLiveStreak } from "../useLiveStreak";
import UsernameClaim from "../components/UsernameClaim";
import { useAuth } from "../auth/AuthContext";
import {
  apiStatusMessage,
  displayHandle,
  followingOnlySelf,
  formatFocusDuration,
  memberCountLabel,
  normalizeInviteCode,
  rankLeaderboard,
  readLeaderboardEntry,
  readPublicProfile,
  readSquad,
  readSquadBoard,
  validateSquadName,
  validateUsername,
  type LeaderboardEntry,
  type PublicProfile,
  type RankedLeaderboardEntry,
  type SquadBoard,
  type SquadSummary,
} from "../leaderboard";
import styles from "./Leaderboard.module.css";

type Props = {
  user: User;
};

type Tab = "following" | "squads";

function BoardRow({
  row,
  onOpen,
}: {
  row: RankedLeaderboardEntry;
  onOpen: (username: string) => void;
}) {
  const handle = displayHandle(row.username);
  return (
    <article className={row.isSelf ? styles.rowSelf : styles.row}>
      <span className={styles.rank}>{row.rank}</span>
      <div className={styles.who}>
        {row.username ? (
          <button type="button" className={styles.handleBtn} onClick={() => onOpen(row.username ?? "")}>
            {handle}
          </button>
        ) : (
          <span className={styles.handle}>{handle}</span>
        )}
        {row.isSelf && <span className={styles.you}>You</span>}
        {row.studiedToday && (
          <span className={styles.studied}>
            <span className={styles.dot} aria-hidden="true" />
            Studied today
          </span>
        )}
      </div>
      <div className={styles.metrics}>
        <span>
          <em>Today</em>
          {formatFocusDuration(row.todayMinutes)}
        </span>
        <span>
          <em>Week</em>
          {formatFocusDuration(row.weekMinutes)}
        </span>
        <span>
          <em>Streak</em>
          {row.streak}d
        </span>
      </div>
    </article>
  );
}

function PublicCard({
  profile,
  busy,
  error,
  onFollow,
}: {
  profile: PublicProfile;
  busy: boolean;
  error: string | null;
  onFollow: () => void;
}) {
  return (
    <section className={styles.profileCard} aria-label="Public profile">
      <div className={styles.profileHead}>
        <div>
          <h2 className={styles.profileName}>{displayHandle(profile.username)}</h2>
          <p className={styles.muted}>
            {profile.followerCount} followers · {profile.followingCount} following
          </p>
        </div>
        {!profile.isSelf && (
          <button type="button" className={styles.followBtn} onClick={onFollow} disabled={busy}>
            {profile.isFollowing ? "Unfollow" : "Follow"}
          </button>
        )}
      </div>
      <div className={styles.profileStats}>
        <div>
          <span>Streak</span>
          <strong>{profile.streak}d</strong>
        </div>
        <div>
          <span>Today</span>
          <strong>{formatFocusDuration(profile.todayMinutes)}</strong>
        </div>
        <div>
          <span>This week</span>
          <strong>{formatFocusDuration(profile.weekMinutes)}</strong>
        </div>
      </div>
      {error && <p className={styles.error}>{error}</p>}
    </section>
  );
}

export default function Leaderboard({ user }: Props) {
  const { refreshProfile } = useAuth();
  const streak = useLiveStreak(user.id);
  const [tab, setTab] = useState<Tab>("following");
  const [username, setUsername] = useState<string | null>(user.username);

  const [lookup, setLookup] = useState("");
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [followError, setFollowError] = useState<string | null>(null);

  const [following, setFollowing] = useState<LeaderboardEntry[]>([]);
  const [followingLoaded, setFollowingLoaded] = useState(false);
  const [followingError, setFollowingError] = useState<string | null>(null);

  const [squads, setSquads] = useState<SquadSummary[]>([]);
  const [squadsLoaded, setSquadsLoaded] = useState(false);
  const [squadsError, setSquadsError] = useState<string | null>(null);
  const [selectedSquadId, setSelectedSquadId] = useState<string | null>(null);
  const [squadBoard, setSquadBoard] = useState<SquadBoard | null>(null);
  const [squadMembers, setSquadMembers] = useState<LeaderboardEntry[]>([]);
  const [squadBoardError, setSquadBoardError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [squadName, setSquadName] = useState("");
  const [inviteInput, setInviteInput] = useState("");
  const [squadActionError, setSquadActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [leaveArmed, setLeaveArmed] = useState(false);

  useEffect(() => {
    setUsername(user.username);
  }, [user.username]);

  const loadFollowing = useCallback(async () => {
    try {
      const result = await window.electronAPI.getFollowingLeaderboard();
      if (!result.ok) {
        setFollowing([]);
        setFollowingError(apiStatusMessage(result.error));
        setFollowingLoaded(true);
        return;
      }
      const rows = (Array.isArray(result.entries) ? result.entries : [])
        .map(readLeaderboardEntry)
        .filter((row): row is LeaderboardEntry => row !== null);
      setFollowing(rows);
      setFollowingError(null);
      setFollowingLoaded(true);
    } catch (error) {
      setFollowing([]);
      setFollowingError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
      setFollowingLoaded(true);
    }
  }, []);

  const loadSquads = useCallback(async (preferId?: string | null) => {
    try {
      const result = await window.electronAPI.getSquads();
      if (!result.ok) {
        setSquads([]);
        setSquadsError(apiStatusMessage(result.error));
        setSquadsLoaded(true);
        return;
      }
      const next = (Array.isArray(result.squads) ? result.squads : [])
        .map(readSquad)
        .filter((squad): squad is SquadSummary => squad !== null);
      setSquads(next);
      setSquadsError(null);
      setSquadsLoaded(true);
      setSelectedSquadId((current) => {
        const wanted = preferId ?? current;
        if (wanted && next.some((squad) => squad.squadId === wanted)) return wanted;
        return next[0]?.squadId ?? null;
      });
    } catch (error) {
      setSquads([]);
      setSquadsError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
      setSquadsLoaded(true);
    }
  }, []);

  const loadSquadBoard = useCallback(async (squadId: string) => {
    try {
      const result = await window.electronAPI.getSquadLeaderboard(squadId);
      if (!result.ok) {
        setSquadBoard(null);
        setSquadMembers([]);
        setSquadBoardError(apiStatusMessage(result.error));
        return;
      }
      const board = readSquadBoard(result.squad);
      const members = (Array.isArray(result.members) ? result.members : [])
        .map(readLeaderboardEntry)
        .filter((row): row is LeaderboardEntry => row !== null);
      setSquadBoard(board);
      setSquadMembers(members);
      setSquadBoardError(board ? null : "Could not read that squad.");
    } catch (error) {
      setSquadBoard(null);
      setSquadMembers([]);
      setSquadBoardError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
    }
  }, []);

  useEffect(() => {
    void loadFollowing();
  }, [loadFollowing, user.id]);

  useEffect(() => {
    if (tab === "squads") void loadSquads();
  }, [tab, loadSquads, user.id]);

  useEffect(() => {
    if (tab !== "squads" || !selectedSquadId) {
      setSquadBoard(null);
      setSquadMembers([]);
      return;
    }
    setLeaveArmed(false);
    setCopied(false);
    void loadSquadBoard(selectedSquadId);
  }, [tab, selectedSquadId, loadSquadBoard]);

  const rankedFollowing = useMemo(() => rankLeaderboard(following), [following]);
  const rankedSquad = useMemo(() => rankLeaderboard(squadMembers), [squadMembers]);

  const openProfile = async (raw: string) => {
    const checked = validateUsername(raw);
    if (!checked.ok) {
      setLookupError(checked.error);
      setProfile(null);
      return;
    }
    setTab("following");
    setLookup(checked.username);
    setLookupError(null);
    setFollowError(null);
    try {
      const result = await window.electronAPI.getPublicProfile(checked.username);
      if (!result.ok) {
        setProfile(null);
        setLookupError(apiStatusMessage(result.error));
        return;
      }
      const next = readPublicProfile(result.profile);
      if (!next) {
        setProfile(null);
        setLookupError("That public profile could not be read.");
        return;
      }
      setProfile(next);
    } catch (error) {
      setProfile(null);
      setLookupError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
    }
  };

  const toggleFollow = async () => {
    if (!profile?.username || profile.isSelf) return;
    setProfileBusy(true);
    setFollowError(null);
    try {
      const result = profile.isFollowing
        ? await window.electronAPI.unfollowUser(profile.username)
        : await window.electronAPI.followUser(profile.username);
      if (!result.ok) {
        setFollowError(apiStatusMessage(result.error));
        return;
      }
      await openProfile(profile.username);
      await loadFollowing();
    } catch (error) {
      setFollowError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
    } finally {
      setProfileBusy(false);
    }
  };

  const createSquad = async () => {
    const checked = validateSquadName(squadName);
    if (!checked.ok) {
      setSquadActionError(checked.error);
      return;
    }
    try {
      const result = await window.electronAPI.createSquad(checked.name);
      if (!result.ok) {
        setSquadActionError(apiStatusMessage(result.error));
        return;
      }
      const created = readSquad(result.squad);
      setSquadName("");
      setCreateOpen(false);
      setSquadActionError(null);
      await loadSquads(created?.squadId ?? null);
    } catch (error) {
      setSquadActionError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
    }
  };

  const joinSquad = async () => {
    const code = normalizeInviteCode(inviteInput);
    if (!code) {
      setSquadActionError("Invite codes look like FLOW-AB23.");
      return;
    }
    try {
      const result = await window.electronAPI.joinSquad(code);
      if (!result.ok) {
        setSquadActionError(apiStatusMessage(result.error));
        return;
      }
      const joined = readSquad(result.squad);
      setInviteInput("");
      setJoinOpen(false);
      setSquadActionError(null);
      await loadSquads(joined?.squadId ?? null);
    } catch (error) {
      setSquadActionError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
    }
  };

  const copyInvite = async () => {
    const code = squadBoard?.inviteCode;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setSquadActionError("Could not copy the invite code.");
    }
  };

  const leaveSquad = async () => {
    if (!selectedSquadId) return;
    if (!leaveArmed) {
      setLeaveArmed(true);
      return;
    }
    try {
      const result = await window.electronAPI.leaveSquad(selectedSquadId);
      if (!result.ok) {
        setSquadActionError(apiStatusMessage(result.error));
        setLeaveArmed(false);
        return;
      }
      setLeaveArmed(false);
      await loadSquads(null);
    } catch (error) {
      setSquadActionError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
      setLeaveArmed(false);
    }
  };

  return (
    <div className="page">
      <NavBarTop currentCoins={user.coins} streak={streak} userName={user.name} />
      <div className={styles.content}>
        <h1 className={styles.title}>Squads</h1>
        {!username && (
          <UsernameClaim
            currentUsername={null}
            onClaimed={async (claimed) => {
              setUsername(claimed);
              await refreshProfile();
            }}
          />
        )}
        <div className={styles.segmented} role="tablist" aria-label="Leaderboard views">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "following"}
            className={tab === "following" ? styles.segmentActive : styles.segment}
            onClick={() => setTab("following")}
          >
            Following
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "squads"}
            className={tab === "squads" ? styles.segmentActive : styles.segment}
            onClick={() => setTab("squads")}
          >
            Study Squads
          </button>
        </div>

        {tab === "following" ? (
          <>
            <form
              className={styles.lookup}
              onSubmit={(event) => {
                event.preventDefault();
                void openProfile(lookup);
              }}
            >
              <input
                className={styles.input}
                type="text"
                value={lookup}
                placeholder="Look up @username"
                autoComplete="off"
                spellCheck={false}
                aria-label="Look up a public username"
                onChange={(event) => setLookup(event.target.value)}
              />
              <button type="submit" className={styles.secondaryBtn}>
                Look up
              </button>
            </form>
            {lookupError && <p className={styles.error}>{lookupError}</p>}
            {profile && (
              <PublicCard profile={profile} busy={profileBusy} error={followError} onFollow={() => void toggleFollow()} />
            )}
            <div className={styles.boardHead}>
              <h2 className={styles.sectionTitle}>Following</h2>
              <button type="button" className={styles.secondaryBtn} onClick={() => void loadFollowing()}>
                Refresh
              </button>
            </div>
            {!followingLoaded ? (
              <div className={styles.list}>
                <Skeleton height={64} />
                <Skeleton height={64} />
                <Skeleton height={64} />
              </div>
            ) : followingError ? (
              <div className={styles.empty}>{followingError}</div>
            ) : (
              <>
                {followingOnlySelf(following) && (
                  <div className={styles.empty}>
                    You are not following anyone yet. Look up a username to follow them.
                  </div>
                )}
                {rankedFollowing.length > 0 && (
                  <div className={styles.list}>
                    {rankedFollowing.map((row) => (
                      <BoardRow key={`${row.username ?? "self"}-${row.rank}`} row={row} onOpen={(name) => void openProfile(name)} />
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <div className={styles.squadActions}>
              <button type="button" className={styles.secondaryBtn} onClick={() => setCreateOpen((open) => !open)}>
                Create squad
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={() => setJoinOpen((open) => !open)}>
                Join squad
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={() => void loadSquads(selectedSquadId)}>
                Refresh
              </button>
            </div>
            {createOpen && (
              <form
                className={styles.lookup}
                onSubmit={(event) => {
                  event.preventDefault();
                  void createSquad();
                }}
              >
                <input
                  className={styles.input}
                  type="text"
                  value={squadName}
                  placeholder="Squad name"
                  maxLength={40}
                  aria-label="New squad name"
                  onChange={(event) => setSquadName(event.target.value)}
                />
                <button type="submit" className={styles.secondaryBtn}>
                  Create
                </button>
              </form>
            )}
            {joinOpen && (
              <form
                className={styles.lookup}
                onSubmit={(event) => {
                  event.preventDefault();
                  void joinSquad();
                }}
              >
                <input
                  className={styles.input}
                  type="text"
                  value={inviteInput}
                  placeholder="FLOW-AB23"
                  maxLength={12}
                  aria-label="Squad invite code"
                  onChange={(event) => setInviteInput(event.target.value)}
                />
                <button type="submit" className={styles.secondaryBtn}>
                  Join
                </button>
              </form>
            )}
            {squadActionError && <p className={styles.error}>{squadActionError}</p>}
            {!squadsLoaded ? (
              <div className={styles.list}>
                <Skeleton height={64} />
                <Skeleton height={64} />
                <Skeleton height={64} />
              </div>
            ) : squadsError ? (
              <div className={styles.empty}>{squadsError}</div>
            ) : squads.length === 0 ? (
              <div className={styles.empty}>You are not in a study squad yet. Create one or join with an invite code.</div>
            ) : (
              <>
                <div className={styles.pills} role="group" aria-label="Your squads">
                  {squads.map((squad) => (
                    <button
                      key={squad.squadId}
                      type="button"
                      className={selectedSquadId === squad.squadId ? styles.pillActive : styles.pill}
                      aria-pressed={selectedSquadId === squad.squadId}
                      onClick={() => setSelectedSquadId(squad.squadId)}
                    >
                      {squad.name}
                    </button>
                  ))}
                </div>
                {squadBoard && (
                  <section className={styles.squadHead}>
                    <div className={styles.squadHeadTop}>
                      <div>
                        <h2 className={styles.sectionTitle}>{squadBoard.name}</h2>
                        <p className={styles.muted}>{memberCountLabel(squadBoard.memberCount)} members</p>
                      </div>
                      <div className={styles.squadHeadActions}>
                        <button type="button" className={styles.secondaryBtn} onClick={() => void copyInvite()}>
                          {copied ? "Copied" : squadBoard.inviteCode || "Copy invite"}
                        </button>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() => selectedSquadId && void loadSquadBoard(selectedSquadId)}
                        >
                          Refresh
                        </button>
                        <button type="button" className={styles.leaveBtn} onClick={() => void leaveSquad()}>
                          {leaveArmed ? "Confirm leave" : "Leave squad"}
                        </button>
                      </div>
                    </div>
                  </section>
                )}
                {leaveArmed && (
                  <p className={styles.muted}>Leave this squad? Click Confirm leave to continue.</p>
                )}
                {squadBoardError ? (
                  <div className={styles.empty}>{squadBoardError}</div>
                ) : rankedSquad.length === 0 ? (
                  <div className={styles.empty}>No squad members to show yet.</div>
                ) : (
                  <div className={styles.list}>
                    {rankedSquad.map((row) => (
                      <BoardRow key={`${row.username ?? "self"}-${row.rank}`} row={row} onOpen={(name) => void openProfile(name)} />
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
