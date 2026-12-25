# FlowState

**Privacy-first desktop study accountability app with local AI focus tracking.**

[getflowstate.org](https://getflowstate.org)

<p align="center">
  <img src="./docs/media/dashboard.png" width="90%" alt="FlowState Dashboard" />
</p>

<p align="center">
  <img src="./docs/media/dashboard-heatmap.gif" width="32%" alt="Dashboard & Rolling Heatmap" />
  <img src="./docs/media/history-analytics.gif" width="32%" alt="History & Trend Analytics" />
  <img src="./docs/media/squads-friends.gif" width="32%" alt="Study Squads & Friends" />
</p>

---

## What it is

FlowState is a cross-platform desktop app (Windows x64 and Apple Silicon macOS) that verifies whether what's on your screen matches your chosen study subjects and todos, then gamifies deep work with streaks, focus grades, coins, analytics, and study squads.

## Local AI & Privacy

Screen verification runs locally on your machine:

- **Strictly on-device:** Screenshots, raw OCR text, embeddings, focused app names, URLs, and per-check labels stay on your device and are never stored, logged, or transmitted.
- **What syncs:** Only account info, aggregate session summaries, todos, and social/squad stats sync to the cloud.
- **Built for real study workflows:** Multi-monitor OCR and whole-screen classification with majority-of-last-3-checks smoothing, duration-scaled check intervals, 5-minute AFK prompts, and a customizable Allowed Apps/Sites list so ambiguous screens aren't falsely penalized.

## Features

- **Real-time local focus tracking** with subject-aware classification and todo tracking
- **Rolling-year heatmap & analytics** with custom pure-SVG trend charts (`7D` / `30D` / `All`), focus percentage, study hours, and subject breakdowns
- **Study Squads & Friends** with 7-day consistency grids, squad leaderboards, subject mix charts, and daily streaks

## Tech Stack

| Layer | Tech |
|---|---|
| Desktop / UI | Electron, React 19, TypeScript, Vite, CSS Modules (custom SVG charts) |
| Local AI Sidecar | Python inference sidecar (multi-monitor OCR + on-device classification) |
| Cloud Backend | AWS SAM, Cognito, DynamoDB, S3 |

## Contact

Built by [Ethan Tay](https://github.com/1prcntethan) · [LinkedIn](https://www.linkedin.com/in/ethanjtay/)
