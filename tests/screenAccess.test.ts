import { describe, expect, it } from "vitest";
import {
  pythonLaunchCandidates,
  screenAccessPythonCandidates,
  selectPython,
} from "../src/main/sidecarLifecycle";

describe("screen access Python selection", () => {
  it("uses the sidecar Windows launchers and keeps the macOS command", () => {
    expect(screenAccessPythonCandidates("win32", null)).toEqual(pythonLaunchCandidates("win32"));
    expect(screenAccessPythonCandidates("win32", null)).toEqual([
      { command: "py", args: ["-3.12"] },
      { command: "py", args: ["-3.11"] },
      { command: "python", args: [] },
    ]);
    expect(screenAccessPythonCandidates("darwin", null)).toEqual([{ command: "python3.12", args: [] }]);
  });

  it("keeps the FLOWSTATE_PYTHON override on Windows and macOS", () => {
    expect(screenAccessPythonCandidates("win32", "C:\\Python312\\python.exe")).toEqual([
      { command: "C:\\Python312\\python.exe", args: [] },
    ]);
    expect(screenAccessPythonCandidates("darwin", "/opt/python3.12")).toEqual([
      { command: "/opt/python3.12", args: [] },
    ]);
  });

  it("selects Windows py -3.12 before py -3.11 and python", () => {
    expect(
      selectPython([
        { command: "py", args: ["-3.12"], version: null },
        { command: "py", args: ["-3.11"], version: "3.11" },
        { command: "python", args: [], version: "3.14" },
      ]),
    ).toEqual({ command: "py", args: ["-3.11"] });
    expect(
      selectPython([
        { command: "py", args: ["-3.12"], version: "3.12" },
        { command: "py", args: ["-3.11"], version: "3.11" },
        { command: "python", args: [], version: "3.12" },
      ]),
    ).toEqual({ command: "py", args: ["-3.12"] });
  });
});
