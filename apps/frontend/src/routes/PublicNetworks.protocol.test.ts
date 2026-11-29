// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { protocolGap } from "./PublicNetworks";

describe("protocolGap", () => {
  it("tells a network on a newer or older protocol from a compatible one", () => {
    expect(protocolGap(2, 2)).toBeNull();
    expect(protocolGap(3, 2)).toBe("newer");
    expect(protocolGap(undefined, 2)).toBe("older");
    expect(protocolGap(0, 2)).toBe("older");
    expect(protocolGap(1, undefined)).toBeNull();
  });
});
