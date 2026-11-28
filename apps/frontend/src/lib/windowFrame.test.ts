// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isWindowFrame, windowFrameUrl } from "./windowFrame";

describe("windowFrameUrl", () => {
  it("puts the route under the basename with the window flag, keeping its own query", () => {
    expect(windowFrameUrl("/models")).toBe("/admin-ui/models?pom-window=1");
    expect(windowFrameUrl("/deploy?mode=image")).toBe("/admin-ui/deploy?mode=image&pom-window=1");
    expect(windowFrameUrl("/")).toBe("/admin-ui/?pom-window=1");
  });

  it("is not a window's content on a page opened without the flag", () => {
    expect(isWindowFrame()).toBe(false);
  });
});
