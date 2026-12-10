import { SESSION_ID, STATE_HOME } from "./world.js";

export const SESSIONS_DIR = `${STATE_HOME}/ai-harness/agent-mail/sessions`;
export const SLUG = "worker-a1";
export const POINTER = `${SESSIONS_DIR}/${SESSION_ID}.slug`;
export const inboxPath = (slug: string) => `${SESSIONS_DIR}/${slug}.inbox.json`;
export const statuslinePath = (slug: string) => `${SESSIONS_DIR}/${slug}.statusline.json`;
export const READ_HINT = "agent-mail-notifier read <id>";
export const readOf = (message: { readonly key: string }) =>
  `agent-mail-notifier read ${message.key.slice(message.key.indexOf(":") + 1)}`;

export interface Message {
  readonly rung: "agent-mail" | "buzz" | "git-inbox";
  readonly class: "direct" | "broadcast";
  readonly sender: string;
  readonly subject: string;
  readonly filed_at: string;
  readonly key: string;
}

/** A DM filed three minutes before the tests' clock starts. */
export const DM: Message = {
  rung: "agent-mail",
  class: "direct",
  sender: "worker-b1@laptop1",
  subject: "sync-git and install-harness for the new mod",
  filed_at: "2026-10-25T14:27Z",
  key: "agent-mail:1234",
};

export const BROADCAST: Message = {
  rung: "buzz",
  class: "broadcast",
  sender: "helper-1@host-alpha",
  subject: "main is open again",
  filed_at: "2026-10-25T14:10Z",
  key: "buzz:88",
};

/** Filed after the tests' clock starts, so it is newer than every other here. */
export const LATER: Message = {
  rung: "git-inbox",
  class: "direct",
  sender: "builder1@box-c1",
  subject: "proof readings for box-c1",
  filed_at: "2026-10-25T14:31Z",
  key: "git-inbox:7",
};

/** `messages` as `<slug>.inbox.json` holds them, newest first as given. */
export function inbox(messages: readonly Message[], truncated = 0): string {
  const sorted = messages.map((message) =>
    Object.fromEntries(
      Object.entries({ ...message, id: Number(message.key.slice(message.key.indexOf(":") + 1)) }).sort(([a], [b]) =>
        a < b ? -1 : 1,
      ),
    ),
  );
  return `${JSON.stringify({
    actions: [],
    count: sorted.length,
    messages: sorted,
    read_hint: READ_HINT,
    schema: "aih-inbox/v1",
    truncated,
  })}\n`;
}

/** The pointer the SessionStart hook writes: the slug and a newline. */
export const pointer = (slug: string) => `${slug}\n`;

/** This session's pointer and inbox, for a world's `files`. */
export const mailbox = (messages: readonly Message[], slug = SLUG) => ({
  [POINTER]: pointer(slug),
  [inboxPath(slug)]: inbox(messages),
});
