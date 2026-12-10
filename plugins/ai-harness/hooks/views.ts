import { type GlyphId, glyphOf } from "./components/glyphs.js";
import type { MessageRow, Row, Section, TargetRow, ViewId } from "./components/pane.js";
import { DEFAULT_DISPLAY, type Entry, type HostIndicators, timeOf } from "./contract.js";
import { ageOf, type Inbox, type Message, type Summary } from "./messages.js";

export const BLOCKED_WORDS: Readonly<Record<string, string>> = {
  draft: "waits on a draft",
  busy: "session busy",
  question: "question open",
  boundary: "held at a boundary",
  backoff: "backing off",
  "not-ready": "pane not ready",
  other: "blocked",
};

export const STATE_WORDS: Readonly<Record<string, string>> = {
  armed: "armed",
  waiting: "waiting",
  held: "held",
  queued: "queued",
  firing: "firing",
  fired: "fired",
  verified: "verified",
  "gave-up": "gave up",
  refused: "refused",
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Time left to `target`, in the unit shown: seconds under a minute, else whole minutes up. */
export function remaining(target: number, now: number): string {
  const left = target - now;
  if (left <= 0) return "now";
  if (left < MINUTE) return `${Math.ceil(left / SECOND)}s`;
  if (left < HOUR) return `${Math.ceil(left / MINUTE)}m`;
  const minutes = Math.ceil(left / MINUTE);
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`;
}

/** The entry's countdown: to its fixed fire time when it has one, else to the next check. */
export function countdownOf(entry: Entry, now: number): string | undefined {
  const fires = timeOf(entry.fires_at);
  if (fires !== undefined) return `fires in ${remaining(fires, now)}`;
  const next = timeOf(entry.next_check_at);
  return next === undefined ? undefined : `next in ${remaining(next, now)}`;
}

/** Band order (design § Surfaces): waiting or held injections, then reloads, then the rest. */
export function rankOf(entry: Entry): number {
  if (entry.kind === "injection" && (entry.state === "waiting" || entry.state === "held")) return 0;
  if (entry.kind === "reload") return 1;
  return 2;
}

export const ordered = (entries: readonly Entry[]): Entry[] =>
  entries.map((entry, at) => ({ entry, at })).sort((a, b) => rankOf(a.entry) - rankOf(b.entry) || a.at - b.at).map(({ entry }) => entry);

export const viewOf = (entry: Entry): ViewId => (entry.kind === "reload" ? "reloads" : "armed");

export function glyphFor(entry: Entry): GlyphId {
  if (entry.state === "verified") return "state.done";
  if (entry.state === "gave-up" || entry.state === "refused") return "state.failed";
  if (entry.kind === "injection") return "kind.injection";
  if (entry.kind === "reload") return "kind.reload";
  if (entry.kind === "check-in") return "kind.check-in";
  return "kind.other";
}

const stateWord = (state: string): string => STATE_WORDS[state] ?? state;

/** What the entry's chip says: its glyph, label, wait (else state) and countdown. */
export function chipLabel(entry: Entry, now: number): string {
  const word =
    entry.blocked_on === null ? stateWord(entry.state) : (BLOCKED_WORDS[entry.blocked_on] ?? entry.blocked_on);
  const countdown = countdownOf(entry, now);
  return [glyphOf(glyphFor(entry)), entry.label, word, ...(countdown === undefined ? [] : [countdown])].join(" ");
}

/** `2026-10-25T14:30:00Z` as `14:30Z`. */
export const clockOf = (time: string): string => {
  const ms = timeOf(time);
  return ms === undefined ? time : `${new Date(ms).toISOString().slice(11, 16)}Z`;
};

/** True once the mod's clock passes `next_tick_at` plus the stale allowance. */
export function isStale(contract: HostIndicators, now: number): boolean {
  const next = timeOf(contract.next_tick_at);
  const allowance = contract.display.stale_after_seconds ?? DEFAULT_DISPLAY.stale_after_seconds ?? 300;
  return next !== undefined && now > next + allowance * SECOND;
}

export const staleNote = (contract: HostIndicators): string =>
  `${glyphOf("text.stale")} not refreshed since ${clockOf(contract.written_at)}`;

export function rowOf(session: string, entry: Entry, now: number, dim: boolean): Row {
  return {
    key: `${session}:${entry.id}`,
    title: entry.label,
    state: stateWord(entry.state),
    ...(entry.blocked_on === null ? {} : { blocked: BLOCKED_WORDS[entry.blocked_on] ?? entry.blocked_on }),
    ...(entry.reason === null ? {} : { reason: entry.reason }),
    ...(() => {
      const countdown = countdownOf(entry, now);
      return countdown === undefined ? {} : { countdown };
    })(),
    detail: Object.entries(entry.detail),
    dim,
  };
}

/** The live sessions other than `own`, by name. */
function others(contract: HostIndicators, own: string): [string, { name: string; entries: readonly Entry[] }][] {
  return Object.entries(contract.sessions)
    .filter(([id]) => id !== own)
    .sort(([, a], [, b]) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The Armed view: this session's entries, then each other live session's. */
export function armedSections(contract: HostIndicators, own: string, now: number, dim: boolean): Section[] {
  const mine = contract.sessions[own];
  return [
    {
      key: "this",
      title: mine === undefined ? "This session" : `This session (${mine.name})`,
      rows: ordered(mine?.entries ?? []).map((entry) => rowOf(own, entry, now, dim)),
      empty: "nothing armed for this session",
    },
    ...others(contract, own).map(([id, session]) => ({
      key: id,
      title: session.name,
      rows: ordered(session.entries).map((entry) => rowOf(id, entry, now, dim)),
      empty: "nothing armed",
    })),
  ];
}

/** The Reloads view's targets: each target's installed build and last refresh result. */
export function targetRows(contract: HostIndicators): TargetRow[] {
  return Object.entries(contract.targets)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, target]) => ({
      key: name,
      text: `${name}: installed ${target.installed ?? "unknown"}, last refresh ${target.last_refresh_result ?? "unknown"}${
        target.last_refresh_at === undefined ? "" : ` at ${clockOf(target.last_refresh_at)}`
      }`,
    }));
}

/** The Reloads view's sessions: each session's reload entries, this session first. */
export function reloadSections(contract: HostIndicators, own: string, now: number, dim: boolean): Section[] {
  const sessions = [
    ...(contract.sessions[own] === undefined ? [] : ([[own, contract.sessions[own]]] as const)),
    ...others(contract, own),
  ];
  const sections = sessions
    .map(([id, session]) => ({
      key: `reloads:${id}`,
      title: id === own ? `This session (${session.name})` : session.name,
      rows: session.entries.filter((entry) => entry.kind === "reload").map((entry) => rowOf(id, entry, now, dim)),
      empty: "",
    }))
    .filter((section) => section.rows.length > 0);
  return sections.length > 0
    ? sections
    : [{ key: "reloads:none", title: "Sessions", rows: [], empty: "no session has a reload waiting" }];
}

const messageGlyph = (kind: string): string =>
  glyphOf(kind === "direct" ? "message.direct" : "message.broadcast");

/** The message chip (design § Notifications): `<glyph> <count> <class> <sender> <age>`. */
export const messageChipCount = (summary: Summary): string =>
  `${messageGlyph(summary.class)} ${summary.count} ${summary.class === "direct" ? "direct" : "broadcast"}`;

export const messageChipDetail = (summary: Summary, now: number): string =>
  `${summary.sender} ${ageOf(summary.filed_at, now)}`;

/** One message of the Messages view: who sent it on which rung and when, then its subject. */
export const messageRowOf = (message: Message, now: number, compact = false): MessageRow => ({
  key: message.key,
  header: compact
    ? `${messageGlyph(message.class)} ${message.rung} ${message.sender} ${ageOf(message.filed_at, now)}`
    : `${messageGlyph(message.class)} ${message.rung} ${message.class} from ${message.sender}, ${ageOf(message.filed_at, now)}`,
  subject: message.subject,
  readable: message.read !== undefined,
  takeable: message.take !== undefined,
});

export function messageCounts(inbox: Inbox) {
  const channels = ["git-inbox", "agent-mail", "buzz"]
    .map((rung) => `${rung} ${inbox.messages.filter((message) => message.rung === rung).length}`);
  const pending = inbox.actionOnly.length + inbox.messages.filter((message) => message.take !== undefined).length;
  const other = inbox.truncated === 0 ? "" : ` | unlisted ${inbox.truncated}`;
  return { unread: inbox.messages.length + inbox.truncated, detail: `${channels.join(" | ")}${other} | ${pending} pending`, pending };
}

export function messageSummaryLine(inbox: Inbox): string {
  const { unread, detail } = messageCounts(inbox);
  return `${unread} unread | ${detail}`;
}
