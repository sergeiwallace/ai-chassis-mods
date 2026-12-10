export const INBOX_SCHEMA = "aih-inbox/v1";

/** A slug or session id that may name a file: the notifier's own `_SLUG_SAFE`, minus dot names. */
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;
const MESSAGE_KEY = /^(agent-mail|buzz|git-inbox):[0-9]+$/;
const MESSAGE_FIELDS = ["rung", "class", "sender", "subject", "filed_at", "key"] as const;
const TAKE_COMMAND = /^(?:(?:git-inbox|inbox) take|\/git-inbox-take) ([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const READ_COMMAND = /^(?:inbox|agent-mail-notifier) read [0-9]+$/;

export interface Message {
  readonly rung: string;
  readonly class: string;
  readonly sender: string;
  readonly subject: string;
  readonly filed_at: string;
  readonly key: string;
  readonly read?: string;
  readonly take?: string;
}

export interface Inbox {
  readonly messages: readonly Message[];
  readonly actionOnly: readonly Message[];
  readonly truncated: number;
}

/** The status-line record's fields the chip draws; its glyph and text are the notifier's, unused. */
export interface Summary {
  readonly class: string;
  readonly count: number;
  readonly sender: string;
  readonly filed_at: string;
}

export type InboxReading =
  | { readonly kind: "ok"; readonly inbox: Inbox }
  | { readonly kind: "absent" }
  | { readonly kind: "unreadable"; readonly reason: string };

/** `$XDG_STATE_HOME/ai-harness/agent-mail/sessions`, XDG's default state home under HOME. */
export function messagesDir(stateHome: string | undefined, home: string | undefined): string | undefined {
  const root =
    stateHome !== undefined && stateHome !== ""
      ? stateHome
      : home !== undefined && home !== ""
        ? `${home}/.local/state`
        : undefined;
  return root === undefined ? undefined : `${root.replace(/\/$/, "")}/ai-harness/agent-mail/sessions`;
}

/** `text` as a name a file may carry, or undefined when it is empty or could leave the directory. */
export function safeName(text: string | undefined): string | undefined {
  const name = text?.trim();
  if (name === undefined || name === "" || name === "." || name === "..") return undefined;
  return SAFE_NAME.test(name) ? name : undefined;
}

export const pointerPath = (dir: string, sessionId: string): string | undefined => {
  const id = safeName(sessionId);
  return id === undefined ? undefined : `${dir}/${id}.slug`;
};
export const inboxPath = (dir: string, slug: string): string => `${dir}/${slug}.inbox.json`;
export const summaryPath = (dir: string, slug: string): string => `${dir}/${slug}.statusline.json`;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `text` with every control character a terminal could act on turned into a space. */
export const plain = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");

/**
 * The producer's `read_hint` for one message: its `<id>` placeholder becomes the message's id, the
 * digits after the rung in its validated key, so the command names the message the button is on.
 */
const readCommand = (hint: unknown, key: string): string | undefined => {
  if (typeof hint !== "string") return undefined;
  const id = key.slice(key.indexOf(":") + 1);
  const command = plain(hint).trim().replace("<id>", id);
  return READ_COMMAND.test(command) && command.endsWith(` ${id}`) ? command : undefined;
};

function parseMessage(value: unknown, hint: unknown): Message | string {
  if (!isObject(value)) return "a message is not an object";
  for (const field of MESSAGE_FIELDS) {
    if (typeof value[field] !== "string") return `a message's ${field} is not a string`;
  }
  const key = value.key as string;
  if (!MESSAGE_KEY.test(key) || !key.startsWith(`${value.rung}:`)) return "a message key is not <rung>:<id>";
  const text = (field: (typeof MESSAGE_FIELDS)[number]) => plain(value[field] as string);
  const read = value.unreadable === true ? undefined : (readCommand(value.read_hint, key) ?? readCommand(hint, key));
  let take: string | undefined;
  if (value.rung === "git-inbox") {
    for (const candidate of [value.take_hint, value.action]) {
      if (typeof candidate !== "string") continue;
      const command = plain(candidate).trim();
      const id = TAKE_COMMAND.exec(command)?.[1];
      if (id !== undefined && (value.envelope_id === undefined || id === value.envelope_id)) {
        take = command;
        break;
      }
    }
  }
  return {
    rung: text("rung"),
    class: text("class"),
    sender: text("sender"),
    subject: text("subject"),
    filed_at: text("filed_at"),
    key,
    ...(read === undefined ? {} : { read }),
    ...(take === undefined ? {} : { take }),
  };
}

/** `<slug>.inbox.json`'s text read as aih-inbox/v1, or why it cannot be. */
export function parseInbox(text: string, name: string): InboxReading {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: "unreadable", reason: `${name} is not JSON` };
  }
  if (!isObject(parsed)) return { kind: "unreadable", reason: `${name} is not a JSON object` };
  if (parsed.schema !== INBOX_SCHEMA) {
    return {
      kind: "unreadable",
      reason: `${name} schema ${JSON.stringify(parsed.schema ?? null)} is not ${INBOX_SCHEMA}`,
    };
  }
  if (!Array.isArray(parsed.messages)) return { kind: "unreadable", reason: `${name} messages is not a list` };
  const messages = new Map<string, Message>();
  for (const value of parsed.messages) {
    const row = parseMessage(value, parsed.read_hint);
    if (typeof row === "string") return { kind: "unreadable", reason: `${name}: ${row}` };
    if (!messages.has(row.key)) messages.set(row.key, row);
  }
  const actionOnly = new Map<string, Message>();
  for (const value of Array.isArray(parsed.actions) ? parsed.actions : []) {
    const row = parseMessage(value, parsed.read_hint);
    if (typeof row === "string" || row.take === undefined) continue;
    const unread = messages.get(row.key);
    if (unread === undefined) {
      if (!actionOnly.has(row.key)) actionOnly.set(row.key, row);
    } else if (unread.take === undefined) {
      messages.set(row.key, { ...unread, take: row.take });
    }
  }
  const truncated = typeof parsed.truncated === "number" && parsed.truncated > 0 ? Math.floor(parsed.truncated) : 0;
  return { kind: "ok", inbox: { messages: [...messages.values()], actionOnly: [...actionOnly.values()], truncated } };
}

/** `<slug>.statusline.json`'s text as the chip's summary; undefined when blank or not a record. */
export function parseSummary(text: string): Summary | undefined {
  if (text.trim() === "") return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(parsed)) return undefined;
  const { class: kind, count, sender, filed_at } = parsed;
  if (typeof kind !== "string" || typeof sender !== "string" || typeof filed_at !== "string") return undefined;
  if (typeof count !== "number" || count < 1) return undefined;
  return { class: plain(kind), count: Math.floor(count), sender: plain(sender), filed_at: plain(filed_at) };
}

/**
 * The chip's summary of `messages`: the newest sender and time. The notifier's
 * status-line ordering can prefer direct messages. `extra` counts unlisted messages.
 */
export function summaryOf(messages: readonly Message[], extra: number, preferDirect = false): Summary | undefined {
  if (messages.length === 0) return undefined;
  const direct = preferDirect ? messages.filter((message) => message.class === "direct") : [];
  const newest = (direct.length > 0 ? direct : messages).reduce((best, message) =>
    (Date.parse(message.filed_at) || 0) > (Date.parse(best.filed_at) || 0) ? message : best,
  );
  return {
    class: newest.class,
    count: messages.length + extra,
    sender: newest.sender,
    filed_at: newest.filed_at,
  };
}

const MINUTE = 60_000;

/** How long ago `filed_at` was: `just now` under a minute, else minutes, hours or days. */
export function ageOf(filedAt: string, now: number): string {
  const filed = Date.parse(filedAt);
  if (Number.isNaN(filed)) return filedAt;
  const minutes = Math.floor((now - filed) / MINUTE);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / (24 * 60))}d ago`;
}
