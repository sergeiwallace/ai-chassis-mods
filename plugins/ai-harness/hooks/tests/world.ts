import type { Args, On, ProcessRunResult, RenderPropsOf } from "claude-code";
import type { Engine } from "claude-code/testing";
import { mock, test as kitTest } from "claude-code/testing";

export const SESSION_ID = "4b1f6c2e-0d1a-4c55-9a77-3e2f1a0b9c11";
export const OTHER_ID = "8c2d7e3f-1e2b-4d66-8b88-4f3a2b1c0d22";
export const HOME = "/var/me";
export const STATE_HOME = "/var/me/.local/state";
export const HOST_JSON = `${STATE_HOME}/ai-harness/indicators/host.json`;
/** 2026-10-25 14:30:00 UTC: the fixtures' `written_at`. */
export const START_MS = Date.UTC(2026, 9, 25, 14, 30, 0);
export const SURFACES = ["terminal", "desktop"] as const;
export const SESSION = { surface: "terminal", isInteractive: true, cwd: "/work/ai-harness" } as const;
export const AIH = {
  command: "aih",
  args: "",
  origin: { kind: "composer" },
  presentation: { isFullscreen: false, columns: 120 },
} as const;
export const aih = (args: string) => ({ ...AIH, args });
export const REFRESH = "ai-harness indicators snapshot";

/**
 * One load of the hooks module per test is most of a test's time, and on a loaded host it can
 * pass `claude plugin test`'s 5000 ms default (beads-ui measured up to 10.5 s at load 50), so
 * every test here gets 20 s unless it names its own options.
 */
export const HOOKS_TIMEOUT_MS = 20_000;
export const test = ((name: string, options: unknown, body?: unknown) =>
  body === undefined
    ? (kitTest as (...args: unknown[]) => unknown)(name, { timeoutMs: HOOKS_TIMEOUT_MS }, options)
    : (kitTest as (...args: unknown[]) => unknown)(
        name,
        { timeoutMs: HOOKS_TIMEOUT_MS, ...(options as object) },
        body,
      )) as unknown as typeof kitTest;

export const ok = (stdout = ""): ProcessRunResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  isStdoutTruncated: false,
  isStderrTruncated: false,
});
export const exit = (exitCode: number, stderr: string): ProcessRunResult => ({
  exitCode,
  stdout: "",
  stderr,
  isStdoutTruncated: false,
  isStderrTruncated: false,
});

export interface WorldOptions {
  /** The host contract's text when the session starts; none when not given. */
  contract?: unknown;
  /** The contract's raw text, for a file that is not a contract. */
  contractText?: string;
  env?: Readonly<Record<string, string>>;
  stored?: Readonly<Record<string, unknown>>;
  /** What `$.process.run` answers for the refresh; it may write a new contract first. */
  run?: (argv: readonly string[]) => ProcessRunResult | Error;
  /** Other files on the host when the session starts, by path: the notifier's, say. */
  files?: Readonly<Record<string, string>>;
  /** What `$.prompt.fill` answers: whether the box took the text. */
  fillTaken?: boolean;
}

export function world(on: On, options: WorldOptions = {}) {
  const runs: string[] = [];
  const toasts: string[] = [];
  const statuses: (string | undefined)[] = [];
  const opened: Args<"ui.open">[] = [];
  const closed: string[] = [];
  const reads: string[] = [];
  const fills: { text: string; mode: string }[] = [];
  const submits: string[] = [];
  const commands: string[] = [];
  const clock = mock.clock(on, { now: START_MS });
  const files = new Map<string, { text: string; mtimeMs: number }>();
  const text =
    options.contractText ?? (options.contract === undefined ? undefined : JSON.stringify(options.contract));
  if (text !== undefined) files.set(HOST_JSON, { text, mtimeMs: START_MS - 1_000 });
  for (const [path, body] of Object.entries(options.files ?? {})) {
    files.set(path, { text: body, mtimeMs: START_MS - 1_000 });
  }
  /** The projector writes the contract now: new text, the clock's time as its mtime. */
  const write = (contract: unknown) =>
    files.set(HOST_JSON, { text: JSON.stringify(contract), mtimeMs: clock.now() });
  /** Another writer puts `body` at `path` now, the clock's time as its mtime. */
  const put = (path: string, body: string) => files.set(path, { text: body, mtimeMs: clock.now() });
  const store = new Map<string, unknown>(Object.entries(options.stored ?? {}));

  on("session.start", (_engine, e) => ({ cwd: e.cwd }));
  on("session.end", (_engine, e) => e);
  on("session.id", () => ({ value: SESSION_ID }));
  on("command.register", (_engine, e) => ({ value: { command: e.name } }));
  mock.env(on, options.env ?? { HOME, XDG_STATE_HOME: STATE_HOME });
  on("store.get", (_engine, e) => ({ value: store.get(e.key) }));
  on("store.set", (_engine, e) => {
    store.set(e.key, JSON.parse(JSON.stringify(e.value)));
    return { value: undefined };
  });
  on("fs.stat", (_engine, e) => {
    const file = files.get(e.path);
    return file === undefined
      ? { deny: `ENOENT: ${e.path}` }
      : { value: { kind: "file", size: file.text.length, mtimeMs: file.mtimeMs, isLink: false } };
  });
  on("fs.read", (_engine, e) => {
    reads.push(e.path);
    const file = files.get(e.path);
    return file === undefined ? { deny: `ENOENT: ${e.path}` } : { value: file.text };
  });
  on("process.run", (_engine, e) => {
    runs.push(e.argv.join(" "));
    const answer = options.run?.(e.argv) ?? exit(1, `unscripted: ${e.argv.join(" ")}`);
    return answer instanceof Error ? { deny: answer.message } : { value: answer };
  });
  on("ui.toast", (_engine, e) => {
    toasts.push(e.text);
    return { value: undefined };
  });
  on("ui.status", (_engine, e) => {
    statuses.push(e.text);
    return { value: undefined };
  });
  on("ui.open", (_engine, e) => {
    opened.push(e);
    return { value: { isPlaced: true } as never };
  });
  on("ui.close", (_engine, e) => {
    closed.push(e.id);
    return { value: undefined };
  });
  on("prompt.fill", (_engine, e) => {
    fills.push({ text: e.text, mode: e.mode });
    return { isFilled: options.fillTaken !== false };
  });
  on("prompt.submit", (_engine, e) => {
    submits.push(e.text);
    return { text: e.text };
  });
  on("command.run", (_engine, e) => {
    commands.push(`${e.command} ${e.args}`);
    return {};
  });
  on("ui.render", { component: "AbovePrompt" }, () => ({
    type: "Box",
    props: { key: "engine-band" },
    children: [],
  }));

  return {
    runs,
    toasts,
    statuses,
    opened,
    closed,
    reads,
    fills,
    submits,
    commands,
    clock,
    files,
    store,
    write,
    put,
  };
}

export const BAND_PROPS: RenderPropsOf["AbovePrompt"] = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 10,
  bodyColumns: 120,
  scroll: { offset: 0, bodyRows: 9 },
  view: {},
};

export const PANE_PROPS: RenderPropsOf["Pane"] = {
  title: "ai-harness",
  isFocused: true,
  bodyColumns: 100,
  placement: "dock",
  scroll: { offset: 0, bodyRows: 28 },
  view: {},
};

export const VIEWPORT = { columns: 120, rows: 30, isFullscreen: false } as const;

/** Inline prepend plugin that calls `$.ui.close` so tests exercise the mod's `ui.close` hook. */
export const hostClosePlugin = {
  name: "host-close",
  tier: "builtin" as const,
  register(on: On) {
    on("command.run", { command: "__host-close" }, async ($, e) => {
      await $.ui.close({ id: e.args });
      return {};
    });
  },
};

export const closeFromHost = ($: Engine, id: string) =>
  $.command.run({ ...AIH, command: "__host-close", args: id });
