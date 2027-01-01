import { useCallback, useEffect, useMemo, useState } from "react";
import type { User } from "../types";
import Avatar from "../components/Avatar";
import NavBarTop from "../components/NavBarTop";
import SegmentedControl from "../components/SegmentedControl";
import Skeleton from "../components/Skeleton";
import SquadTrendChart from "../components/SquadTrendChart";
import SubjectDonut from "../components/SubjectDonut";
import UsernameClaim from "../components/UsernameClaim";
import WindowPager from "../components/WindowPager";
import { useAuth } from "../auth/AuthContext";
import { formatDayRange } from "../historyAnalytics";
import { localDayKey } from "../localDay";
import {
  apiStatusMessage,
  displayHandle,
  followingOnlySelf,
  formatFocusDuration,
  memberCountLabel,
  normalizeInviteCode,
  rankLeaderboard,
  readFollowerEntry,
  readLeaderboardEntry,
  readPublicProfile,
  readSquad,
  readSquadBoard,
  validateSquadName,
  validateUsername,
  type FollowerEntry,
  type LeaderboardEntry,
  type PublicProfile,
  type RankedLeaderboardEntry,
  type SquadBoard,
  type SquadSummary,
} from "../leaderboard";
import {
  canPageSquadWindow,
  consistencyGrid,
  memberWindowStats,
  rankSquadMembers,
  shiftedWindowEnd,
  squadSubjectShares,
  squadMemberTrendSeries,
  squadSummary,
  squadTrendPoints,
  windowKeys,
  type SquadTrendMetric,
  type SquadWindow,
} from "../squadAnalytics";
import styles from "./Leaderboard.module.css";

type Props = {
  user: User;
  streak: number;
};

type Tab = "squads" | "friends";

const WINDOWS: { id: SquadWindow; label: string }[] = [
  { id: "7D", label: "7D" },
  { id: "30D", label: "30D" },
];
const TREND_METRICS: { id: SquadTrendMetric; label: string }[] = [
  { id: "hours", label: "Study hours" },
  { id: "grade", label: "Average grade" },
];
const TREND_VIEWS: { id: "squad" | "individual"; label: string }[] = [
  { id: "squad", label: "Squad" },
  { id: "individual", label: "Individual" },
];
const TABS: { id: Tab; label: string }[] = [
  { id: "squads", label: "Squads" },
  { id: "friends", label: "Friends" },
];

function PublicCard({
  profile,
  busy,
  error,
  onFollow,
  onBlock,
  onReport,
  reportOpen,
  reportNote,
  onReportNote,
  onReportReason,
}: {
  profile: PublicProfile;
  busy: boolean;
  error: string | null;
  onFollow: () => void;
  onBlock: () => void;
  onReport: () => void;
  reportOpen: boolean;
  reportNote: string;
  onReportNote: (value: string) => void;
  onReportReason: (reason: string) => void;
}) {
  const stats = memberWindowStats(profile, "7D", localDayKey(new Date()));
  return (
    <section className={styles.profileCard} aria-label="Public profile">
      <div className={styles.profileHead}>
        <div className={styles.identity}>
          <Avatar name={profile.username ?? "You"} src={profile.avatarUrl} size={48} />
          <div>
            <h2 className={styles.profileName}>{displayHandle(profile.username)}</h2>
            <p className={styles.muted}>
              {profile.followerCount} followers · {profile.followingCount} following
            </p>
          </div>
        </div>
        {!profile.isSelf && (
          <button type="button" className={styles.followBtn} onClick={onFollow} disabled={busy || profile.isBlocked}>
            {profile.isFollowing ? "Unfollow" : profile.followsYou ? "Follow back" : "Follow"}
          </button>
        )}
      </div>
      {!profile.isSelf && (
        <div className={styles.profileHead}>
          <button type="button" className={styles.secondaryBtn} onClick={onBlock} disabled={busy}>
            {profile.isBlocked ? "Unblock" : "Block"}
          </button>
          <button type="button" className={styles.secondaryBtn} onClick={onReport} disabled={busy}>
            Report
          </button>
        </div>
      )}
      {!profile.isSelf && reportOpen && (
        <div className={styles.profileHead}>
          {["spam", "harassment", "impersonation", "other"].map((reason) => (
            <button
              key={reason}
              type="button"
              className={styles.secondaryBtn}
              onClick={() => onReportReason(reason)}
              disabled={busy}
            >
              {reason}
            </button>
          ))}
          <input
            className={styles.input}
            type="text"
            value={reportNote}
            maxLength={200}
            placeholder="Optional note"
            aria-label="Optional report note"
            onChange={(event) => onReportNote(event.target.value)}
          />
        </div>
      )}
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
        <div>
          <span>Avg grade</span>
          <strong>{stats.averageGrade}</strong>
        </div>
      </div>
      {profile.recentSubjects.length > 0 && (
        <div className={styles.subjectPills} aria-label="Recent subjects">
          {profile.recentSubjects.map((subject) => (
            <span key={subject} className={styles.subjectPill}>
              {subject}
            </span>
          ))}
        </div>
      )}
      {error && <p className={styles.error}>{error}</p>}
    </section>
  );
}

function FriendCard({
  row,
  todayKey,
  onOpen,
}: {
  row: RankedLeaderboardEntry;
  todayKey: string;
  onOpen: (username: string) => void;
}) {
  const stats = memberWindowStats(row, "7D", todayKey);
  return (
    <article className={row.isSelf ? styles.friendSelf : styles.friendCard}>
      <div className={styles.profileHead}>
        <div className={styles.who}>
          <Avatar name={row.username ?? "You"} src={row.avatarUrl} size={40} />
          {row.username ? (
            <button type="button" className={styles.handleBtn} onClick={() => onOpen(row.username ?? "")}>
              {displayHandle(row.username)}
            </button>
          ) : (
            <span className={styles.handle}>{displayHandle(row.username)}</span>
          )}
          {row.isSelf && <span className={styles.you}>You</span>}
          {stats.studiedToday && (
            <span className={styles.studied}>
              <span className={styles.dot} aria-hidden="true" />
              Studied today
            </span>
          )}
        </div>
      </div>
      <div className={styles.profileStats}>
        <div>
          <span>Streak</span>
          <strong>{row.streak}d</strong>
        </div>
        <div>
          <span>Today</span>
          <strong>{formatFocusDuration(row.todayMinutes)}</strong>
        </div>
        <div>
          <span>This week</span>
          <strong>{formatFocusDuration(row.weekMinutes)}</strong>
        </div>
        <div>
          <span>Avg grade</span>
          <strong>{stats.averageGrade}</strong>
        </div>
      </div>
      {row.recentSubjects.length > 0 ? (
        <div className={styles.subjectPills} aria-label={`${displayHandle(row.username)} recent subjects`}>
          {row.recentSubjects.map((subject) => (
            <span key={subject} className={styles.subjectPill}>
              {subject}
            </span>
          ))}
        </div>
      ) : (
        <p className={styles.muted}>No recent subject tags yet.</p>
      )}
    </article>
  );
}

export default function Leaderboard({ user, streak }: Props) {
  const { refreshProfile } = useAuth();
  const todayKey = localDayKey(new Date());
  const [tab, setTab] = useState<Tab>("squads");
  const [username, setUsername] = useState<string | null>(user.username);
  const [squadWindow, setSquadWindow] = useState<SquadWindow>("7D");
  const [squadOffset, setSquadOffset] = useState(0);
  const [trendMetric, setTrendMetric] = useState<SquadTrendMetric>("hours");
  const [trendView, setTrendView] = useState<"squad" | "individual">("squad");

  const [lookup, setLookup] = useState("");
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [followError, setFollowError] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportNote, setReportNote] = useState("");

  const [following, setFollowing] = useState<LeaderboardEntry[]>([]);
  const [followingLoaded, setFollowingLoaded] = useState(false);
  const [followingError, setFollowingError] = useState<string | null>(null);
  const [followers, setFollowers] = useState<FollowerEntry[]>([]);
  const [followersLoaded, setFollowersLoaded] = useState(false);
  const [followersError, setFollowersError] = useState<string | null>(null);
  const [followBackBusy, setFollowBackBusy] = useState<string | null>(null);

  const [squads, setSquads] = useState<SquadSummary[]>([]);
  const [squadsLoaded, setSquadsLoaded] = useState(false);
  const [squadsError, setSquadsError] = useState<string | null>(null);
  const [selectedSquadId, setSelectedSquadId] = useState<string | null>(null);
  const [squadBoard, setSquadBoard] = useState<SquadBoard | null>(null);
  const [squadMembers, setSquadMembers] = useState<LeaderboardEntry[]>([]);
  const [squadBoardLoaded, setSquadBoardLoaded] = useState(false);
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

  const loadFollowers = useCallback(async () => {
    try {
      const result = await window.electronAPI.getFollowersLeaderboard();
      if (!result.ok) {
        setFollowers([]);
        setFollowersError(apiStatusMessage(result.error));
        setFollowersLoaded(true);
        return;
      }
      const rows = (Array.isArray(result.entries) ? result.entries : [])
        .map(readFollowerEntry)
        .filter((row): row is FollowerEntry => row !== null);
      setFollowers(rows);
      setFollowersError(null);
      setFollowersLoaded(true);
    } catch (error) {
      setFollowers([]);
      setFollowersError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
      setFollowersLoaded(true);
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
    setSquadBoardLoaded(false);
    try {
      const result = await window.electronAPI.getSquadLeaderboard(squadId);
      if (!result.ok) {
        setSquadBoard(null);
        setSquadMembers([]);
        setSquadBoardError(apiStatusMessage(result.error));
        setSquadBoardLoaded(true);
        return;
      }
      const board = readSquadBoard(result.squad);
      const members = (Array.isArray(result.members) ? result.members : [])
        .map(readLeaderboardEntry)
        .filter((row): row is LeaderboardEntry => row !== null);
      setSquadBoard(board);
      setSquadMembers(members);
      setSquadBoardError(board ? null : "Could not read that squad.");
      setSquadBoardLoaded(true);
    } catch (error) {
      setSquadBoard(null);
      setSquadMembers([]);
      setSquadBoardError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
      setSquadBoardLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadFollowing();
    void loadFollowers();
  }, [loadFollowing, loadFollowers, user.id]);

  useEffect(() => {
    void loadSquads();
  }, [loadSquads, user.id]);

  useEffect(() => {
    if (!selectedSquadId) {
      setSquadBoard(null);
      setSquadMembers([]);
      setSquadBoardLoaded(true);
      return;
    }
    setLeaveArmed(false);
    setCopied(false);
    setTrendView("squad");
    void loadSquadBoard(selectedSquadId);
  }, [selectedSquadId, loadSquadBoard]);

  const rankedFollowing = useMemo(() => rankLeaderboard(following), [following]);
  const windowEndKey = shiftedWindowEnd(squadWindow, todayKey, squadOffset);
  const windowDayKeys = useMemo(() => windowKeys(squadWindow, windowEndKey), [squadWindow, windowEndKey]);
  const paging = canPageSquadWindow(squadWindow, todayKey, squadOffset);
  const rankedSquad = useMemo(
    () => rankSquadMembers(squadMembers, squadWindow, windowEndKey, todayKey),
    [squadMembers, squadWindow, windowEndKey, todayKey],
  );
  const summary = useMemo(
    () => squadSummary(squadMembers, squadWindow, windowEndKey, todayKey),
    [squadMembers, squadWindow, windowEndKey, todayKey],
  );
  const grid = useMemo(
    () => consistencyGrid(squadMembers, windowEndKey, todayKey),
    [squadMembers, windowEndKey, todayKey],
  );
  const trendPoints = useMemo(
    () => squadTrendPoints(squadMembers, squadWindow, windowEndKey, undefined, todayKey),
    [squadMembers, squadWindow, windowEndKey, todayKey],
  );
  const trendSeries = useMemo(
    () => squadMemberTrendSeries(squadMembers, squadWindow, windowEndKey, todayKey),
    [squadMembers, squadWindow, windowEndKey, todayKey],
  );
  const subjectMix = useMemo(() => squadSubjectShares(squadMembers, windowDayKeys), [squadMembers, windowDayKeys]);

  const openProfile = async (raw: string) => {
    const checked = validateUsername(raw);
    if (!checked.ok) {
      setLookupError(checked.error);
      setProfile(null);
      return;
    }
    setTab("friends");
    setLookup(checked.username);
    setLookupError(null);
    setFollowError(null);
    setLookupBusy(true);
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
    } finally {
      setLookupBusy(false);
    }
  };

  const toggleFollow = async () => {
    if (!profile?.username || profile.isSelf) return;
    const previous = profile;
    const nextFollowing = !profile.isFollowing;
    setProfile({ ...profile, isFollowing: nextFollowing });
    setProfileBusy(true);
    setFollowError(null);
    try {
      const result = nextFollowing
        ? await window.electronAPI.followUser(profile.username)
        : await window.electronAPI.unfollowUser(profile.username);
      if (!result.ok) {
        setProfile(previous);
        setFollowError(apiStatusMessage(result.error));
        return;
      }
      await loadFollowing();
      await loadFollowers();
    } catch (error) {
      setProfile(previous);
      setFollowError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
    } finally {
      setProfileBusy(false);
    }
  };

  const toggleBlock = async () => {
    if (!profile?.username || profile.isSelf) return;
    setProfileBusy(true);
    setFollowError(null);
    try {
      const result = profile.isBlocked
        ? await window.electronAPI.unblockUser(profile.username)
        : await window.electronAPI.blockUser(profile.username);
      if (!result.ok) {
        setFollowError(apiStatusMessage(result.error));
        return;
      }
      setProfile({
        ...profile,
        isBlocked: !profile.isBlocked,
        isFollowing: profile.isBlocked ? profile.isFollowing : false,
        followsYou: profile.isBlocked ? profile.followsYou : false,
      });
      await loadFollowing();
      await loadFollowers();
    } catch (error) {
      setFollowError(apiStatusMessage(error instanceof Error ? error.message : String(error)));
    } finally {
      setProfileBusy(false);
    }
  };

  const submitReport = async (reason: string) => {
    if (!profile?.username || profile.isSelf) return;
    setProfileBusy(true);
    setFollowError(null);
    try {
      const result = await window.electronAPI.reportUser({
        username: profile.username,
        reason,
        ...(reportNote.trim() ? { note: reportNote.trim() } : {}),
      });
      if (!result.ok) {
        setFollowError(apiStatusMessage(result.error));
        return;
      }
      setReportOpen(false);
      setReportNote("");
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
      setSquadActionError("Invite codes look like FLOW-AB23CD45.");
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

  const squadAnalyticsLoading = Boolean(selectedSquadId) && !squadBoardLoaded;

  return (
    <div className="page">
      <NavBarTop currentCoins={user.coins} streak={streak} userName={user.name} avatarUrl={user.avatarUrl} />
      <div className={styles.content}>
        <h1 className={styles.title}>Social</h1>
        {!username && (
          <UsernameClaim
            currentUsername={null}
            onClaimed={async (claimed) => {
              setUsername(claimed);
              await refreshProfile();
            }}
          />
        )}
        <SegmentedControl options={TABS} value={tab} onChange={setTab} ariaLabel="Squads and friends" />

        {tab === "friends" ? (
          <>
            <form
              className={styles.lookup}
              onSubmit={(event) => {
                event.preventDefault();
                void openProfile(lookup);
              }}
            >
              <div className={styles.lookupField}>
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
                {lookup && (
                  <button
                    type="button"
                    className={styles.clearLookup}
                    aria-label="Clear search"
                    onClick={() => {
                      setLookup("");
                      setLookupError(null);
                      setProfile(null);
                      setFollowError(null);
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
              <button type="submit" className={styles.secondaryBtn}>
                Look up
              </button>
            </form>
            {lookupError && <p className={styles.error}>{lookupError}</p>}
            {lookupBusy ? (
              <Skeleton height={168} />
            ) : (
              profile && (
                <PublicCard
                  profile={profile}
                  busy={profileBusy}
                  error={followError}
                  onFollow={() => void toggleFollow()}
                  onBlock={() => void toggleBlock()}
                  onReport={() => setReportOpen((open) => !open)}
                  reportOpen={reportOpen}
                  reportNote={reportNote}
                  onReportNote={setReportNote}
                  onReportReason={(reason) => void submitReport(reason)}
                />
              )
            )}
            <div className={styles.boardHead}>
              <h2 className={styles.sectionTitle}>Followers</h2>
              <button type="button" className={styles.secondaryBtn} onClick={() => void loadFollowers()}>
                Refresh
              </button>
            </div>
            {!followersLoaded ? (
              <Skeleton height={72} />
            ) : followersError ? (
              <div className={styles.empty}>{followersError}</div>
            ) : followers.length === 0 ? (
              <div className={styles.empty}>No one is following you yet.</div>
            ) : (
              <div className={styles.list}>
                {followers.map((row) => (
                  <article key={row.username ?? "follower"} className={styles.followerRow}>
                    <Avatar name={row.username ?? "Follower"} src={row.avatarUrl} size={36} />
                    <div className={styles.who}>
                      {row.username ? (
                        <button
                          type="button"
                          className={styles.handleBtn}
                          onClick={() => void openProfile(row.username ?? "")}
                        >
                          {displayHandle(row.username)}
                        </button>
                      ) : (
                        <span className={styles.handle}>{displayHandle(row.username)}</span>
                      )}
                    </div>
                    {row.username && !row.isFollowing && (
                      <button
                        type="button"
                        className={styles.followBtn}
                        disabled={followBackBusy === row.username}
                        onClick={() => {
                          const name = row.username;
                          if (!name) return;
                          setFollowBackBusy(name);
                          setFollowers((current) =>
                            current.map((entry) =>
                              entry.username === name ? { ...entry, isFollowing: true } : entry,
                            ),
                          );
                          void window.electronAPI
                            .followUser(name)
                            .then(async (result) => {
                              if (!result.ok) {
                                setFollowers((current) =>
                                  current.map((entry) =>
                                    entry.username === name ? { ...entry, isFollowing: false } : entry,
                                  ),
                                );
                                setFollowersError(apiStatusMessage(result.error));
                                return;
                              }
                              await loadFollowers();
                              await loadFollowing();
                            })
                            .finally(() => setFollowBackBusy(null));
                        }}
                      >
                        Follow back
                      </button>
                    )}
                    {row.isFollowing && <span className={styles.muted}>Following</span>}
                  </article>
                ))}
              </div>
            )}
            <div className={styles.boardHead}>
              <h2 className={styles.sectionTitle}>Friends</h2>
              <button type="button" className={styles.secondaryBtn} onClick={() => void loadFollowing()}>
                Refresh
              </button>
            </div>
            {!followingLoaded ? (
              <div className={styles.list}>
                <Skeleton height={148} />
                <Skeleton height={148} />
                <Skeleton height={148} />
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
                      <FriendCard
                        key={`${row.username ?? "self"}-${row.rank}`}
                        row={row}
                        todayKey={todayKey}
                        onOpen={(name) => void openProfile(name)}
                      />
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
                  placeholder="FLOW-AB23CD45"
                  maxLength={13}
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
                <Skeleton height={36} width={220} radius={999} />
                <Skeleton height={96} />
                <Skeleton height={168} />
                <Skeleton height={312} />
                <Skeleton height={312} />
                <Skeleton height={72} />
                <Skeleton height={72} />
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
                {leaveArmed && <p className={styles.muted}>Leave this squad? Click Confirm leave to continue.</p>}
                {squadBoardError ? (
                  <div className={styles.empty}>{squadBoardError}</div>
                ) : squadAnalyticsLoading ? (
                  <div className={styles.list}>
                    <Skeleton height={96} />
                    <Skeleton height={168} />
                    <Skeleton height={312} />
                    <Skeleton height={312} />
                    <Skeleton height={72} />
                    <Skeleton height={72} />
                  </div>
                ) : rankedSquad.length === 0 ? (
                  <div className={styles.empty}>No squad members to show yet.</div>
                ) : (
                  <>
                    <div className={styles.windowRow}>
                      <WindowPager
                        label={formatDayRange(windowDayKeys[0] ?? windowEndKey, windowEndKey)}
                        canPrev={paging.prev}
                        canNext={paging.next}
                        onPrev={() => setSquadOffset((offset) => offset + 1)}
                        onNext={() => setSquadOffset((offset) => Math.max(0, offset - 1))}
                        ariaLabel="Squad date window"
                      />
                      <SegmentedControl
                        options={WINDOWS}
                        value={squadWindow}
                        onChange={(next) => {
                          setSquadWindow(next);
                          setSquadOffset(0);
                        }}
                        ariaLabel="Squad window"
                        role="group"
                      />
                    </div>
                    <section className={styles.summaryBar} aria-label="Squad summary">
                      <div>
                        <span>Study hours</span>
                        <strong>{formatFocusDuration(summary.totalMinutes)}</strong>
                      </div>
                      <div>
                        <span>Average grade</span>
                        <strong>{summary.averageGrade}</strong>
                      </div>
                      <div>
                        <span title="Members with any study time in this window">Studied this window</span>
                        <strong>
                          {summary.activeMembers} / {summary.memberCount}
                        </strong>
                      </div>
                    </section>
                    <section className={styles.panel} aria-label="Seven day consistency">
                      <h2 className={styles.sectionTitle}>7-day consistency</h2>
                      <div className={styles.gridHead}>
                        <span />
                        {grid[0]?.days.map((day) => (
                          <span key={day.key}>{day.key.slice(8)}</span>
                        ))}
                        <span>Streak</span>
                      </div>
                      {grid.map((row) => (
                        <div key={`${row.username ?? "self"}-grid`} className={styles.gridRow}>
                          <span className={styles.gridName}>
                            {displayHandle(row.username)}
                            {row.isSelf ? " · You" : ""}
                          </span>
                          {row.days.map((day) => (
                            <span
                              key={day.key}
                              className={day.studied ? styles.cellOn : styles.cellOff}
                              title={`${day.key} · ${day.minutes}m`}
                            />
                          ))}
                          <span className={styles.gridStreak}>{row.streak}d</span>
                        </div>
                      ))}
                    </section>
                    <section className={styles.panel} aria-label="Squad trend">
                      <div className={styles.boardHead}>
                        <h2 className={styles.sectionTitle}>Trend</h2>
                        <div className={styles.trendToggles}>
                          <SegmentedControl
                            options={TREND_VIEWS}
                            value={trendView}
                            onChange={setTrendView}
                            ariaLabel="Trend view"
                            role="group"
                          />
                          <SegmentedControl
                            options={TREND_METRICS}
                            value={trendMetric}
                            onChange={setTrendMetric}
                            ariaLabel="Trend metric"
                            role="group"
                          />
                        </div>
                      </div>
                      <SquadTrendChart
                        points={trendPoints}
                        series={trendView === "individual" ? trendSeries : undefined}
                        metric={trendMetric}
                      />
                    </section>
                    <section className={styles.panel} aria-label="Squad subjects">
                      <h2 className={styles.sectionTitle}>Subject mix</h2>
                      <SubjectDonut shares={subjectMix.shares} totalMinutes={subjectMix.totalMinutes} />
                    </section>
                    <div className={styles.boardHead}>
                      <h2 className={styles.sectionTitle}>Members</h2>
                    </div>
                    <div className={styles.list}>
                      {rankedSquad.map((row) => {
                        const stats = memberWindowStats(row, squadWindow, windowEndKey, todayKey);
                        return (
                          <article key={`${row.username ?? "self"}-${row.rank}`} className={row.isSelf ? styles.rowSelf : styles.row}>
                            <span className={styles.rank}>{row.rank}</span>
                            <Avatar name={row.username ?? "You"} src={row.avatarUrl} size={36} />
                            <div className={styles.who}>
                              {row.username ? (
                                <button
                                  type="button"
                                  className={styles.handleBtn}
                                  onClick={() => void openProfile(row.username ?? "")}
                                >
                                  {displayHandle(row.username)}
                                </button>
                              ) : (
                                <span className={styles.handle}>{displayHandle(row.username)}</span>
                              )}
                              {row.isSelf && <span className={styles.you}>You</span>}
                              {stats.studiedToday && (
                                <span className={styles.studied}>
                                  <span className={styles.dot} aria-hidden="true" />
                                  Studied today
                                </span>
                              )}
                            </div>
                            <div className={styles.metrics}>
                              <span>
                                <em>{squadWindow}</em>
                                {formatFocusDuration(stats.minutes)}
                              </span>
                              <span>
                                <em>Grade</em>
                                {stats.averageGrade}
                              </span>
                              <span>
                                <em>Streak</em>
                                {row.streak}d
                              </span>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
