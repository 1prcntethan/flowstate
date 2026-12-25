import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import NavBarBottom from "../src/components/NavBarBottom";
import { HistoryView } from "../src/pages/History";
import {
  filterHistory,
  formatSessionWhen,
  historySubjects,
  readHistorySession,
  summarizeHistory,
  type HistorySession,
} from "../src/history";

const sessions: HistorySession[] = [
  {
    sessionId: "SESSION#2026-12-18T15:04:00.000Z",
    subjects: ["Calculus"],
    durationMinutes: 50,
    focusScore: 94,
    pointsEarned: 40,
  },
  {
    sessionId: "SESSION#2026-12-17T09:30:00.000Z",
    subjects: ["History"],
    durationMinutes: 25,
    focusScore: 81,
    pointsEarned: 12,
  },
  {
    sessionId: "SESSION#2026-12-16T18:00:00.000Z",
    subjects: ["Calculus", "Physics"],
    durationMinutes: 40,
    focusScore: 88,
    pointsEarned: 22,
  },
];

describe("history sessions", () => {
  it("reads a saved session and keeps a row without a subject", () => {
    expect(
      readHistorySession({
        sessionId: "SESSION#2026-12-18T15:04:00.000Z",
        subject: "Calculus",
        durationMinutes: 50,
        focusScore: 94,
        pointsEarned: 40,
      }),
    ).toEqual(sessions[0]);
    expect(
      readHistorySession({
        sessionId: "SESSION#2026-12-18T15:04:00.000Z",
        durationMinutes: 50,
        focusScore: 94,
        pointsEarned: 40,
      }),
    ).toEqual({
      sessionId: "SESSION#2026-12-18T15:04:00.000Z",
      subjects: [],
      durationMinutes: 50,
      focusScore: 94,
      pointsEarned: 40,
    });
    expect(readHistorySession({ sessionId: "SESSION#2026-12-18T15:04:00.000Z" })).toBeNull();
    expect(
      readHistorySession({
        sessionId: "SESSION#2026-12-18T15:04:00.000Z",
        subject: "Calculus",
        durationMinutes: 20,
        focusScore: null,
        pointsEarned: 0,
        trackingEnabled: true,
        noData: true,
      }),
    ).toEqual({
      sessionId: "SESSION#2026-12-18T15:04:00.000Z",
      subjects: ["Calculus"],
      durationMinutes: 20,
      focusScore: null,
      pointsEarned: 0,
      noData: true,
    });
    expect(
      readHistorySession({
        sessionId: "SESSION#2026-12-18T15:04:00.000Z",
        subject: "Math, CS",
        durationMinutes: 50,
        focusScore: 94,
        pointsEarned: 40,
      })?.subjects,
    ).toEqual(["Math", "CS"]);
  });

  it("filters by subject and summarizes the visible sessions", () => {
    expect(historySubjects(sessions)).toEqual(["Calculus", "History", "Physics"]);
    const calculus = filterHistory(sessions, ["Calculus"]);
    expect(filterHistory(sessions, ["Calculus", "Physics"])).toHaveLength(1);
    expect(calculus).toHaveLength(2);
    expect(summarizeHistory(calculus)).toEqual({
      sessionCount: 2,
      totalMinutes: 90,
      averageFocus: 91,
    });
    expect(summarizeHistory([])).toEqual({
      sessionCount: 0,
      totalMinutes: 0,
      averageFocus: 0,
    });
  });
});

describe("history page", () => {
  it("renders date, subject, duration, grade, and coins", () => {
    const html = renderToStaticMarkup(
      createElement(HistoryView, {
        sessions,
        selectedSubjects: [],
        onToggleSubject: () => undefined,
        now: new Date(2026, 11, 21, 15, 0, 0),
      }),
    );
    expect(html).toContain(formatSessionWhen(sessions[0].sessionId));
    expect(html).toContain("Calculus");
    expect(html).toContain("0h 50m");
    expect(html).toContain("A");
    expect(html).toContain("94% focus");
    expect(html).toContain("+40 coins");
    expect(html).toContain("All");
    expect(html).toContain("Physics");
    expect(html).toContain("7D");
    expect(html).toContain("30D");
    expect(html).toContain("Total study hours");
    expect(html).toContain("Average grade");
    expect(html).toContain("Coins earned");
    expect(html).toContain("Streak");
    expect(html).not.toContain("Average focus");
  });

  it("shows an empty state when no sessions exist", () => {
    const html = renderToStaticMarkup(
      createElement(HistoryView, {
        sessions: [],
        selectedSubjects: [],
        onToggleSubject: () => undefined,
        now: new Date(2026, 11, 21, 15, 0, 0),
      }),
    );
    expect(html).toContain("No sessions yet");
    expect(html).not.toContain("Calculus");
    expect(html).toContain("0.0 hrs");
  });

  it("keeps only the selected subject and updates the summary", () => {
    const html = renderToStaticMarkup(
      createElement(HistoryView, {
        sessions,
        selectedSubjects: ["History"],
        onToggleSubject: () => undefined,
        now: new Date(2026, 11, 21, 15, 0, 0),
      }),
    );
    expect(html).toContain("History");
    expect(html).not.toContain("Calculus, Physics");
    expect(html).toContain("0h 25m");
    expect(html).toContain("+12 coins");
    expect(html).toContain("0.4 hrs");
    expect(html).toContain("81%");
  });
});

describe("bottom nav", () => {
  it("wires History, hides Collection, and labels the social tab", () => {
    const html = renderToStaticMarkup(
      createElement(NavBarBottom, {
        nav: () => undefined,
        current: "history",
      }),
    );
    expect(html).toContain("History");
    expect(html).toContain("Dashboard");
    expect(html).toContain("Settings");
    expect(html).toContain("Social");
    expect(html).not.toContain("Squads");
    expect(html).not.toContain("Leaderboard");
    expect(html).not.toContain("Coming soon");
    expect(html).not.toContain('aria-disabled="true"');
    expect(html).not.toContain("Collection");
    expect(html).toContain('aria-current="page"');
  });
});
