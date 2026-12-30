import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BootErrorScreen } from "../src/App";

describe("boot error screen", () => {
  it("lets a stuck signed-in user retry or sign out", () => {
    const html = renderToStaticMarkup(
      createElement(BootErrorScreen, {
        message: "Could not load your profile.",
        onRetry: () => undefined,
        onSignOut: () => undefined,
      }),
    );
    expect(html).toContain("Could not load your profile.");
    expect(html).toContain("Try again");
    expect(html).toContain("Sign out");
  });
});
