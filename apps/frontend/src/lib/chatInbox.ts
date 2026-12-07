// Text a plugin hands to the POM Chat (plugin host SDK version 11,
// `plugin(code).chat.send`): the Whisper plugin's voice commands, for one.
// The inbox lives on the top window of the panel, so a plugin screen drawn in
// a dock window's iframe reaches the Chat of the main panel. A message waits
// until the Chat is mounted; with `submit` the Chat sends it as a turn, else
// it fills the composer.

export interface ChatInboxMessage {
  text: string;
  submit: boolean;
  /** The plugin that sent it. */
  from: string;
}

type Listener = (message: ChatInboxMessage) => void;

interface Inbox {
  pending: ChatInboxMessage[];
  listeners: Set<Listener>;
}

const MAX_TEXT = 16_000;

function inbox(): Inbox {
  let scope: Window = window;
  try {
    // same origin: the panel that holds the Chat
    if (window.top && window.top.location.origin === window.location.origin) scope = window.top;
  } catch {
    // another origin: stay on this window
  }
  const holder = scope as unknown as { __pomChatInbox?: Inbox };
  holder.__pomChatInbox ??= { pending: [], listeners: new Set() };
  return holder.__pomChatInbox;
}

/** Hands `text` to the Chat; opens the Chat screen when nobody listens. */
export function postToChat(text: string, options: { submit?: boolean; from: string }): void {
  const message = { text: text.slice(0, MAX_TEXT), submit: options.submit ?? true, from: options.from };
  if (!message.text.trim()) return;
  const box = inbox();
  if (box.listeners.size > 0) {
    box.listeners.forEach((listener) => listener(message));
    return;
  }
  box.pending.push(message);
  openChatScreen();
}

function openChatScreen() {
  let target: Window = window;
  try {
    if (window.top && window.top.location.origin === window.location.origin) target = window.top;
  } catch {
    // keep this window
  }
  const base = "/admin-ui";
  if (!target.location.pathname.startsWith(`${base}/chat`)) {
    target.history.pushState({}, "", `${base}/chat`);
    target.dispatchEvent(new PopStateEvent("popstate"));
  }
}

/** The Chat listens while mounted; what waited is delivered at once. */
export function subscribeChatInbox(listener: Listener): () => void {
  const box = inbox();
  box.listeners.add(listener);
  const waiting = box.pending.splice(0);
  waiting.forEach((message) => listener(message));
  return () => {
    box.listeners.delete(listener);
  };
}
