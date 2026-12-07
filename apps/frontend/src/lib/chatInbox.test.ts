// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { postToChat, subscribeChatInbox, type ChatInboxMessage } from "./chatInbox";

describe("chat inbox", () => {
  it("keeps a message until the Chat listens, then delivers live ones at once", () => {
    postToChat("turn on the lights", { from: "whisper" });
    const seen: ChatInboxMessage[] = [];
    const stop = subscribeChatInbox((message) => seen.push(message));
    expect(seen).toEqual([{ text: "turn on the lights", submit: true, from: "whisper" }]);
    postToChat("draft only", { from: "whisper", submit: false });
    expect(seen[1]).toEqual({ text: "draft only", submit: false, from: "whisper" });
    postToChat("   ", { from: "whisper" });
    expect(seen).toHaveLength(2);
    stop();
  });
});
