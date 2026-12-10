import { BAND_LEVEL_KEY, type BandInbox, type BandModel, moreText, type Size } from "./components/band.js";
import type { PaneModel, ViewId } from "./components/pane.js";
import { DEFAULT_DISPLAY, type Display, type Entry, parseContract, type Reading } from "./contract.js";
import {
  ageOf,
  type InboxReading,
  inboxPath,
  type Message,
  parseInbox,
  parseSummary,
  pointerPath,
  type Summary,
  safeName,
  summaryOf,
  summaryPath,
} from "./messages.js";
import {
  armedSections,
  chipLabel,
  isStale,
  messageChipCount,
  messageChipDetail,
  messageCounts,
  messageRowOf,
  messageSummaryLine,
  ordered,
  rankOf,
  reloadSections,
  staleNote,
  targetRows,
  viewOf,
} from "./views.js";

/** How often the contract's mtime is looked at (design § Shape: every 5 s, read on change). */
export const POLL_MS = 5_000;
/** How often the clock is read, so a countdown redraws at the unit it shows. */
export const TICK_MS = 1_000;
/** The one host command the mod runs: the projector's pass, for an immediate reading. */
export const REFRESH_ARGV = ["ai-harness", "indicators", "snapshot"] as const;
export const REFRESH_TIMEOUT_MS = 60_000;
/** The toasts kept per session; the oldest leave past this. */
const TOASTED_MAX = 200;

export interface Host {
  now(): Promise<number>;
  every(ms: number, fn: () => void): { cancel(): void };
  /** The file's mtime, or undefined when it cannot be stat'ed. */
  mtime(path: string): Promise<number | undefined>;
  read(path: string): Promise<string>;
  storeGet(key: string): Promise<unknown>;
  storeSet(key: string, value: unknown): Promise<void>;
  invalidate(): void;
  toast(text: string): void;
  status(text: string | undefined): void;
  run(argv: readonly string[], timeoutMs: number): Promise<{ exitCode: number; stderr: string }>;
  openPane(): Promise<void>;
  closePane(): Promise<void>;
  /** Puts `text` in the prompt box at the caret, never submitted; whether the box took it. */
  fill(text: string): Promise<boolean>;
}

export interface Binding {
  readonly sessionId: string;
  readonly path: string | undefined;
  /** True where the surface raises no band (VS Code): the summary goes on the status line. */
  readonly statusLine: boolean;
  /** The notifier's `agent-mail/sessions` directory, or undefined when no state home is known. */
  readonly messagesDir?: string | undefined;
  /** `CLAUDE_CODE_SESSION_NAME`: the slug when the session has no slug pointer. */
  readonly sessionName?: string | undefined;
}

const toastedKey = (session: string) => `toasted:${session}`;
const offKey = (session: string) => `off:${session}`;
/**
 * Each session's chosen size, by session name (else id) as beads-ui keeps its band level, with
 * the `display.collapsed` it was chosen under: a new default replaces it at the next redraw.
 */
export const SIZE_KEY = "band-size";

interface KeptSize {
  readonly collapsed: boolean;
  readonly basis: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const keptSizeOf = (value: unknown): KeptSize | undefined =>
  isRecord(value) && typeof value.collapsed === "boolean" && typeof value.basis === "boolean"
    ? { collapsed: value.collapsed, basis: value.basis }
    : undefined;
const bandKey = (session: string) => `${BAND_LEVEL_KEY}:${session}`;
/** The message keys this session has seen, so a hooks reload raises no toast twice. */
const seenKey = (session: string) => `seen:${session}`;
/** The message keys this session dismissed, until a newer message arrives. */
const dismissedKey = (session: string) => `dismissed:${session}`;
/** The message keys kept per session; the inbox holds at most 20 at a time. */
const SEEN_MAX = 200;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : [];

interface BandDisclosure {
  readonly level: "summary" | "rows";
  readonly shown: number;
}

const SUMMARY: BandDisclosure = { level: "summary", shown: 0 };

function readBandDisclosure(value: unknown): BandDisclosure {
  if (typeof value !== "object" || value === null || !("level" in value) || value.level !== "rows") return SUMMARY;
  const shown = "shown" in value && typeof value.shown === "number" && Number.isSafeInteger(value.shown)
    ? Math.max(0, value.shown)
    : 0;
  return { level: "rows", shown };
}

export class Indicators {
  private host: Host | undefined;
  private binding: Binding = { sessionId: "", path: undefined, statusLine: false };
  private reading: Reading = { kind: "absent" };
  private mtime: number | undefined;
  private now = 0;
  private lastPoll = Number.NEGATIVE_INFINITY;
  private timer: { cancel(): void } | undefined;
  private toasted: string[] = [];
  private shownStatus: string | undefined;
  private drawnSignature = "";
  private view: ViewId = "armed";
  private paneOpen = false;
  private disclosure = SUMMARY;
  private disclosureWrite = Promise.resolve();
  private refreshing = false;
  private refreshFailure: string | undefined;
  private pointerMtime: number | undefined;
  private pointerSlug: string | undefined;
  private slug: string | undefined;
  private inbox: InboxReading = { kind: "absent" };
  private inboxMtime: number | undefined;
  private summary: Summary | undefined;
  private summaryMtime: number | undefined;
  private seen: string[] = [];
  private dismissed: string[] = [];
  private fillNotice: string | undefined;
  private kept: KeptSize | undefined;
  off = false;

  async bind(host: Host, binding: Binding): Promise<void> {
    this.host = host;
    this.binding = binding;
    this.now = await host.now();
    this.toasted = strings(await host.storeGet(toastedKey(binding.sessionId)).catch(() => undefined));
    this.off = (await host.storeGet(offKey(binding.sessionId)).catch(() => undefined)) === true;
    this.seen = strings(await host.storeGet(seenKey(binding.sessionId)).catch(() => undefined));
    this.dismissed = strings(await host.storeGet(dismissedKey(binding.sessionId)).catch(() => undefined));
    const sizes = await host.storeGet(SIZE_KEY).catch(() => undefined);
    this.kept = keptSizeOf(isRecord(sizes) ? sizes[this.sizeName()] : undefined);
    this.disclosure = readBandDisclosure(await host.storeGet(bandKey(binding.sessionId)).catch(() => undefined));
  }

  /** Starts the clock and reads the contract now, unless the session switched the mod off. */
  async start(): Promise<void> {
    if (this.off || this.host === undefined) return;
    this.timer?.cancel();
    this.timer = this.host.every(TICK_MS, () => void this.tick());
    await this.poll(true);
  }

  stop(): void {
    this.timer?.cancel();
    this.timer = undefined;
    if (this.shownStatus !== undefined) this.host?.status(undefined);
    this.shownStatus = undefined;
  }

  private async tick(): Promise<void> {
    if (this.off || this.host === undefined) return;
    this.now = await this.host.now();
    if (this.now - this.lastPoll >= POLL_MS) {
      await this.poll(false);
      return;
    }
    this.refreshSurfaces();
  }

  /** Stats the contract and reads it when its mtime moved (or `force`), then redraws on change. */
  private async poll(force: boolean): Promise<void> {
    const host = this.host;
    if (host === undefined) return;
    this.now = await host.now();
    this.lastPoll = this.now;
    const path = this.binding.path;
    if (path === undefined) {
      this.reading = { kind: "unreadable", reason: "neither XDG_STATE_HOME nor HOME is set" };
    } else {
      const mtime = await host.mtime(path);
      if (mtime === undefined) {
        this.reading = { kind: "absent" };
        this.mtime = undefined;
      } else if (force || mtime !== this.mtime) {
        this.mtime = mtime;
        try {
          this.reading = parseContract(await host.read(path));
        } catch (error) {
          this.reading = { kind: "unreadable", reason: `host.json could not be read: ${String(error)}` };
        }
        await this.raiseToasts();
      }
    }
    if (await this.pollMessages(force)) this.toastMessages(await this.noteMessages());
    this.refreshSurfaces();
  }

  /** One toast per newly seen message, naming its rung, class and sender, never its subject. */
  private toastMessages(fresh: readonly Message[]): void {
    const host = this.host;
    if (host === undefined || this.off || this.display().toasts.message === false) return;
    for (const message of fresh) host.toast(`${message.rung} ${message.class} message from ${message.sender}`);
  }

  /**
   * Records the inbox's keys this session had not seen. A newly seen key ends every dismissal
   * (design § Notifications: hidden "until a newer one arrives"). Returns the new messages.
   */
  private async noteMessages(): Promise<Message[]> {
    const host = this.host;
    if (host === undefined || this.inbox.kind !== "ok") return [];
    const seen = new Set(this.seen);
    const fresh = this.inbox.inbox.messages.filter((message) => !seen.has(message.key));
    if (fresh.length === 0) return [];
    const session = this.binding.sessionId;
    this.seen = [...this.seen, ...fresh.map((message) => message.key)].slice(-SEEN_MAX);
    await host.storeSet(seenKey(session), this.seen).catch(() => undefined);
    if (this.dismissed.length > 0) {
      this.dismissed = [];
      await host.storeSet(dismissedKey(session), this.dismissed).catch(() => undefined);
    }
    return fresh;
  }

  /** The inbox's messages this session has not dismissed, newest first. */
  private visibleMessages(): readonly Message[] {
    if (this.inbox.kind !== "ok") return [];
    const hidden = new Set(this.dismissed);
    return this.inbox.inbox.messages.filter((message) => !hidden.has(message.key));
  }

  private detailMessages(): readonly Message[] {
    if (this.inbox.kind !== "ok") return [];
    const hidden = new Set(this.dismissed);
    return [...this.inbox.inbox.messages, ...this.inbox.inbox.actionOnly].filter((message) => !hidden.has(message.key));
  }

  /** What the message chip summarises: the inbox list, else the notifier's status-line record. */
  private messageSummary(): Summary | undefined {
    if (this.slug === undefined) return undefined;
    if (this.inbox.kind === "ok") {
      return summaryOf(this.visibleMessages(), this.inbox.inbox.truncated, this.binding.statusLine);
    }
    if (this.inbox.kind === "absent") return this.summary;
    return undefined;
  }

  /**
   * Resolves this session's slug (its `<sessionId>.slug` pointer, else `CLAUDE_CODE_SESSION_NAME`),
   * then stats its inbox and status-line files and reads each whose mtime moved (or `force`).
   * Returns true when the inbox was read afresh.
   */
  private async pollMessages(force: boolean): Promise<boolean> {
    const host = this.host;
    const dir = this.binding.messagesDir;
    if (host === undefined || dir === undefined) return false;
    const pointer = pointerPath(dir, this.binding.sessionId);
    if (pointer !== undefined) {
      const mtime = await host.mtime(pointer);
      if (mtime === undefined) {
        this.pointerSlug = undefined;
      } else if (force || mtime !== this.pointerMtime) {
        this.pointerSlug = safeName(await host.read(pointer).catch(() => ""));
      }
      this.pointerMtime = mtime;
    }
    const slug = this.pointerSlug ?? safeName(this.binding.sessionName);
    let fresh = force;
    if (slug !== this.slug) {
      this.slug = slug;
      this.inbox = { kind: "absent" };
      this.inboxMtime = undefined;
      this.summary = undefined;
      this.summaryMtime = undefined;
      fresh = true;
    }
    if (slug === undefined) return false;
    const inboxFile = inboxPath(dir, slug);
    const inboxMtime = await host.mtime(inboxFile);
    let read = false;
    if (inboxMtime === undefined) {
      this.inbox = { kind: "absent" };
    } else if (fresh || inboxMtime !== this.inboxMtime) {
      const name = `${slug}.inbox.json`;
      this.inbox = await host
        .read(inboxFile)
        .then((text) => parseInbox(text, name))
        .catch((error) => ({ kind: "unreadable" as const, reason: `${name} could not be read: ${String(error)}` }));
      read = true;
    }
    this.inboxMtime = inboxMtime;
    const summaryFile = summaryPath(dir, slug);
    const summaryMtime = await host.mtime(summaryFile);
    if (summaryMtime === undefined) {
      this.summary = undefined;
    } else if (fresh || summaryMtime !== this.summaryMtime) {
      this.summary = parseSummary(await host.read(summaryFile).catch(() => ""));
    }
    this.summaryMtime = summaryMtime;
    return read;
  }

  private display(): Display {
    return this.reading.kind === "ok" ? this.reading.contract.display : DEFAULT_DISPLAY;
  }

  /** This session's entries in band order; none while the contract cannot be read. */
  private mine(): Entry[] {
    if (this.reading.kind !== "ok") return [];
    return ordered(this.reading.contract.sessions[this.binding.sessionId]?.entries ?? []);
  }

  private stale(): boolean {
    return this.reading.kind === "ok" && isStale(this.reading.contract, this.now);
  }

  private async raiseToasts(): Promise<void> {
    const host = this.host;
    if (host === undefined || this.off) return;
    const toasts = this.display().toasts;
    const seen = new Set(this.toasted);
    const raised: string[] = [];
    for (const entry of this.mine()) {
      const kind = entry.kind === "reload" ? "reload" : "injection";
      if (toasts[kind] === false) continue;
      let token: string | undefined;
      let text: string | undefined;
      if (entry.state === "waiting" && entry.blocked_on === "draft") {
        token = `${entry.id}|draft`;
        text = `${entry.label} is waiting for the prompt box to clear`;
      } else if (entry.kind === "reload" && (entry.state === "verified" || entry.state === "gave-up")) {
        token = `${entry.id}|${entry.state}|${entry.since}`;
        text = `${entry.label}: ${entry.state === "verified" ? "verified" : "gave up"}`;
      }
      if (token === undefined || text === undefined || seen.has(token)) continue;
      seen.add(token);
      raised.push(token);
      host.toast(text);
    }
    if (raised.length === 0) return;
    this.toasted = [...this.toasted, ...raised].slice(-TOASTED_MAX);
    await host.storeSet(toastedKey(this.binding.sessionId), this.toasted).catch(() => undefined);
  }

  private chipTexts(): string[] {
    const entries = this.mine();
    const text = entries.map((entry) => chipLabel(entry, this.now));
    const inbox = this.inboxSummary();
    if (inbox !== undefined) {
      const firstOther = entries.findIndex((entry) => rankOf(entry) > 1);
      text.splice(firstOther === -1 ? text.length : firstOther, 0, [inbox.count, inbox.detail].filter(Boolean).join(" "));
    }
    return text;
  }

  /** Redraws the band when what it says changed, and keeps the status line on a band-less surface. */
  private refreshSurfaces(): void {
    const host = this.host;
    if (host === undefined) return;
    const texts = this.off ? [] : this.chipTexts();
    const signature = JSON.stringify([
      texts,
      this.stale(),
      this.reading.kind,
      this.mtime,
      this.paneOpen,
      this.view,
      this.slug,
      this.inbox.kind === "unreadable" ? this.inbox.reason : this.inbox.kind,
      this.inboxMtime,
      this.dismissed,
      (this.paneOpen && this.view === "messages") || this.disclosure.level === "rows"
        ? this.detailMessages().map((message) => ageOf(message.filed_at, this.now))
        : undefined,
      this.disclosure,
      this.fillNotice,
      this.collapsed(),
    ]);
    if (signature !== this.drawnSignature) {
      this.drawnSignature = signature;
      host.invalidate();
    }
    if (!this.binding.statusLine) return;
    const first = texts[0];
    const summary =
      first === undefined || !this.display().band
        ? undefined
        : `ai-harness: ${first}${texts.length > 1 ? ` (${moreText(texts.length - 1)})` : ""}`;
    if (summary !== this.shownStatus) {
      this.shownStatus = summary;
      host.status(summary);
    }
  }

  /** The band's model, or undefined when the band draws nothing of its own. */
  band(): BandModel | undefined {
    if (this.off || !this.display().band) return undefined;
    const stale = this.stale();
    const chips = this.mine().map((entry) => ({
      key: `chip:${entry.id}`,
      label: chipLabel(entry, this.now),
      dim: stale,
      onPress: () => void this.openAt(viewOf(entry)),
    }));
    const inbox = this.bandInbox();
    if (chips.length === 0 && inbox === undefined) return undefined;
    const note = this.reading.kind === "ok" && stale ? staleNote(this.reading.contract) : undefined;
    return {
      chips,
      ...(note === undefined ? {} : { staleNote: note }),
      ...(inbox === undefined ? {} : { inbox }),
      onToggle: () => void (this.paneOpen ? this.closePane() : this.openAt("armed")),
      size: this.size(),
    };
  }

  private inboxSummary() {
    const summary = this.messageSummary();
    const counts = this.inbox.kind === "ok"
      ? messageCounts({
          ...this.inbox.inbox,
          messages: this.visibleMessages(),
          actionOnly: this.inbox.inbox.actionOnly.filter((message) => !this.dismissed.includes(message.key)),
        })
      : undefined;
    if (summary === undefined && (counts === undefined || counts.unread + counts.pending === 0)) return undefined;
    return {
      count: summary === undefined ? `${counts?.unread ?? 0} unread | ${counts?.pending ?? 0} pending` : messageChipCount(summary),
      detail: summary === undefined ? "" : messageChipDetail(summary, this.now),
      counts,
    };
  }

  private bandInbox(): BandInbox | undefined {
    const summary = this.inboxSummary();
    if (summary === undefined) return undefined;
    const hasList = this.inbox.kind === "ok";
    return {
      ...summary,
      rows: hasList && this.disclosure.level === "rows"
        ? this.detailMessages().map((message) => messageRowOf(message, this.now, true))
        : undefined,
      shown: this.disclosure.shown,
      notice: this.fillNotice,
      paneOpen: this.paneOpen,
      onExpand: hasList ? () => this.toggleBand() : undefined,
      onMore: (shown) => this.setDisclosure({ level: "rows", shown }),
      onCollapse: (shown) => this.setDisclosure({ level: "rows", shown }),
      onSummary: () => this.setDisclosure(SUMMARY),
      onOpen: () => void this.openAt("messages"),
      onClose: () => void this.closePane(),
      ...this.messageActions(),
    };
  }

  private setDisclosure(state: BandDisclosure): void {
    const host = this.host;
    if (host === undefined) return;
    this.disclosure = state;
    this.refreshSurfaces();
    const key = bandKey(this.binding.sessionId);
    this.disclosureWrite = this.disclosureWrite.then(() => host.storeSet(key, state)).catch(() => undefined);
  }

  private toggleBand(): void {
    this.setDisclosure(this.disclosure.level === "rows" ? SUMMARY : { ...SUMMARY, level: "rows" });
  }

  /** What the Messages view says above its list: why it has none, or what it leaves out. */
  private messageNotices(): string[] {
    const dir = this.binding.messagesDir;
    if (dir === undefined) return ["messages unavailable: neither XDG_STATE_HOME nor HOME is set"];
    if (this.slug === undefined) {
      const pointer =
        this.pointerMtime === undefined
          ? "no sessions/<id>.slug pointer"
          : "the sessions/<id>.slug pointer holds no plain name";
      const name =
        (this.binding.sessionName ?? "").trim() === ""
          ? "CLAUDE_CODE_SESSION_NAME is not set"
          : "CLAUDE_CODE_SESSION_NAME is not a plain name";
      return [`messages unavailable: this session has no slug (${pointer}, and ${name})`];
    }
    const notices: string[] = [];
    if (this.inbox.kind === "unreadable") notices.push(`messages unavailable: ${this.inbox.reason}`);
    if (this.inbox.kind === "absent" && this.summary !== undefined) {
      notices.push(`the notifier wrote no inbox list for ${this.slug}; the band shows its status-line summary only`);
    }
    if (this.inbox.kind === "ok" && this.inbox.inbox.truncated > 0) {
      notices.push(`${this.inbox.inbox.truncated} older unread messages are not listed`);
    }
    if (this.fillNotice !== undefined) notices.push(this.fillNotice);
    return notices;
  }

  private async fillMessageCommand(key: string, action: "read" | "take"): Promise<void> {
    const host = this.host;
    const command = this.detailMessages().find((message) => message.key === key)?.[action];
    if (host === undefined || command === undefined) return;
    const taken = await host.fill(command).catch(() => false);
    this.fillNotice = taken ? undefined : `the prompt box did not take \`${command}\`; enter it manually`;
    this.refreshSurfaces();
  }

  /** `[dismiss]`: the message leaves this session's chip and list until a newer one arrives. */
  async dismiss(key: string): Promise<void> {
    const host = this.host;
    if (host === undefined || this.dismissed.includes(key)) return;
    this.dismissed = [...this.dismissed, key].slice(-SEEN_MAX);
    await host.storeSet(dismissedKey(this.binding.sessionId), this.dismissed).catch(() => undefined);
    this.refreshSurfaces();
  }

  private sizeName(): string {
    const name = (this.binding.sessionName ?? "").trim();
    return name === "" ? this.binding.sessionId : name;
  }

  /** The session's kept size, unless it has none or was chosen under another default. */
  private collapsed(): boolean {
    const basis = this.display().collapsed;
    return this.kept === undefined || this.kept.basis !== basis ? basis : this.kept.collapsed;
  }

  /** Minimize (`true`) or maximize the band and the pane, kept for the session by name. */
  async resize(collapsed: boolean): Promise<void> {
    const host = this.host;
    if (host === undefined) return;
    this.kept = { collapsed, basis: this.display().collapsed };
    const held = await host.storeGet(SIZE_KEY).catch(() => undefined);
    await host
      .storeSet(SIZE_KEY, { ...(isRecord(held) ? held : {}), [this.sizeName()]: this.kept })
      .catch(() => undefined);
    this.refreshSurfaces();
  }

  private size(): Size {
    return {
      collapsed: this.collapsed(),
      count: this.mine().length + (this.inboxSummary() === undefined ? 0 : 1),
      onMinimize: () => void this.resize(true),
      onMaximize: () => void this.resize(false),
    };
  }

  private messageActions() {
    return {
      onRead: (key: string) => void this.fillMessageCommand(key, "read"),
      onTake: (key: string) => void this.fillMessageCommand(key, "take"),
      onDismiss: (key: string) => void this.dismiss(key),
    };
  }

  pane(): PaneModel {
    const notices: string[] = [];
    const stale = this.stale();
    let armed: PaneModel["armed"] = [];
    let targets: PaneModel["targets"] = [];
    let reloads: PaneModel["reloads"] = [];
    const messages = this.detailMessages().map((message) => messageRowOf(message, this.now));
    const messagesEmpty = this.slug === undefined ? "no slug, so no messages" : `no unread messages for ${this.slug}`;
    if (this.view === "messages") {
      notices.push(...this.messageNotices());
    } else if (this.reading.kind === "unreadable") {
      notices.push(`indicators unavailable: ${this.reading.reason}`);
    } else if (this.reading.kind === "absent") {
      notices.push(`indicators unavailable: no host contract at ${this.binding.path ?? "(no path)"} yet`);
    } else {
      const contract = this.reading.contract;
      if (stale) notices.push(`${staleNote(contract)}; shown dim, not live`);
      const source = contract.sources["session-reload"];
      if (this.view === "reloads" && source !== undefined && !source.ok) {
        notices.push(`the reload watcher is not reporting (${source.error ?? "no reason given"})`);
      }
      armed = armedSections(contract, this.binding.sessionId, this.now, stale);
      targets = targetRows(contract);
      reloads = reloadSections(contract, this.binding.sessionId, this.now, stale);
    }
    return {
      view: this.view,
      notices,
      armed,
      targets,
      reloads,
      messages,
      messagesEmpty,
      ...(this.inbox.kind === "ok" ? { messagesSummary: messageSummaryLine(this.inbox.inbox) } : {}),
      refreshing: this.refreshing,
      ...(this.refreshFailure === undefined ? {} : { refreshFailure: this.refreshFailure }),
      onView: (view) => {
        this.view = view;
        this.refreshSurfaces();
      },
      onRefresh: () => void this.refresh(),
      ...this.messageActions(),
      size: this.size(),
    };
  }

  async openAt(view: ViewId): Promise<void> {
    if (this.off || this.host === undefined) return;
    this.view = view;
    this.paneOpen = true;
    await this.host.openPane();
    this.refreshSurfaces();
  }

  async closePane(): Promise<void> {
    this.paneOpen = false;
    await this.host?.closePane();
    this.refreshSurfaces();
  }

  /** The person closed the pane from the engine's mark or a key. */
  closed(): void {
    this.paneOpen = false;
    this.refreshSurfaces();
  }

  /** `[refresh]`: one projector pass now, then the file read again whatever its mtime. */
  async refresh(): Promise<void> {
    const host = this.host;
    if (host === undefined || this.refreshing) return;
    this.refreshing = true;
    this.refreshFailure = undefined;
    this.refreshSurfaces();
    try {
      const result = await host.run(REFRESH_ARGV, REFRESH_TIMEOUT_MS);
      if (result.exitCode !== 0) {
        const detail = result.stderr.trim().split("\n").pop() ?? "";
        this.refreshFailure = `refresh failed: \`${REFRESH_ARGV.join(" ")}\` exited ${result.exitCode}${detail === "" ? "" : `: ${detail}`}`;
      }
    } catch (error) {
      this.refreshFailure = `refresh failed: \`${REFRESH_ARGV.join(" ")}\` did not run: ${String(error)}`;
    }
    this.refreshing = false;
    await this.poll(true);
    this.drawnSignature = "";
    this.refreshSurfaces();
  }

  /** `/aih`, `/aih off|on|min|max`: the reply the command prints. */
  async command(args: string): Promise<string | undefined> {
    const word = args.trim().toLowerCase();
    const host = this.host;
    if (host === undefined) return undefined;
    if (word === "off") {
      this.off = true;
      await host.storeSet(offKey(this.binding.sessionId), true).catch(() => undefined);
      this.stop();
      if (this.paneOpen) await this.closePane();
      this.drawnSignature = "";
      this.refreshSurfaces();
      return "ai-harness indicators are off for this session; /aih on turns them back on.";
    }
    if (word === "on") {
      this.off = false;
      await host.storeSet(offKey(this.binding.sessionId), false).catch(() => undefined);
      await this.start();
      return "ai-harness indicators are on.";
    }
    const inbox = word === "inbox" || word === "messages";
    const size = word === "min" || word === "max";
    if (!inbox && !size && word !== "band" && word !== "") {
      return "Usage: /aih [off|on|min|max|inbox|messages|band].";
    }
    if (this.off) return "ai-harness indicators are off for this session; /aih on turns them back on.";
    if (size) {
      await this.resize(word === "min");
      return undefined;
    }
    if (word === "band") {
      this.toggleBand();
      await this.disclosureWrite;
    } else if (inbox && this.paneOpen && this.view === "messages") {
      await this.closePane();
    } else {
      await this.openAt(inbox ? "messages" : "armed");
    }
    return undefined;
  }
}
