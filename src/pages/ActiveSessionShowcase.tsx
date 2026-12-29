import { useMemo } from "react";
import ActiveSession from "./ActiveSession";
import type { SessionConfig } from "../types";
import appStyles from "../App.module.css";
import "./ActiveSessionShowcase.css";

const SHOWCASE_CONFIG: SessionConfig = {
  subject: "Organic Chemistry",
  subjects: ["Organic Chemistry"],
  durationMinutes: 25,
  breakMode: "manual",
  trackingEnabled: true,
  checkInterval: { minMs: 2000, maxMs: 2000 },
  todos: [
    { id: "todo-1", text: "Read chapter 4 notes", done: false, order: 0 },
    { id: "todo-2", text: "Finish problem set 3", done: false, order: 1 },
    { id: "todo-3", text: "Review lecture slides", done: false, order: 2 },
  ],
};

export default function ActiveSessionShowcase() {
  const config = useMemo(() => SHOWCASE_CONFIG, []);
  return (
    <div className={appStyles.appShell} data-showcase="active-session">
      <div className={appStyles.titlebar}>
        <img src="/logo512dark.svg" alt="Flowstate" />
      </div>
      <div className={appStyles.pageContent}>
        <ActiveSession
          nav={() => undefined}
          config={config}
          onEnd={() => undefined}
        />
      </div>
    </div>
  );
}
