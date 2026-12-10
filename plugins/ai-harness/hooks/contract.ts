export const INDICATORS_SCHEMA = "aih-indicators/v1";

export type BlockedOn = "draft" | "busy" | "question" | "boundary" | "backoff" | "not-ready" | "other";

export interface Entry {
  readonly id: string;
  readonly kind: string;
  readonly mechanism: string;
  readonly label: string;
  readonly command: string;
  readonly state: string;
  readonly blocked_on: BlockedOn | null;
  readonly reason: string | null;
  readonly since: string;
  readonly next_check_at: string | null;
  readonly fires_at: string | null;
  readonly detail: Readonly<Record<string, string>>;
}

export interface Display {
  readonly band: boolean;
  readonly collapsed: boolean;
  readonly toasts: Readonly<Record<string, boolean>>;
  readonly pane_hotkey: string;
  readonly stale_after_seconds?: number;
}

export interface SourceStatus {
  readonly ok: boolean;
  readonly error?: string;
}

export interface TargetSummary {
  readonly installed?: string;
  readonly last_refresh_at?: string;
  readonly last_refresh_result?: string;
}

export interface HostIndicators {
  readonly schema: typeof INDICATORS_SCHEMA;
  readonly written_at: string;
  readonly next_tick_at: string;
  readonly host_profile: string | null;
  readonly display: Display;
  readonly sources: Readonly<Record<string, SourceStatus>>;
  readonly targets: Readonly<Record<string, TargetSummary>>;
  readonly sessions: Readonly<Record<string, { readonly name: string; readonly entries: readonly Entry[] }>>;
}

export type Reading =
  | { readonly kind: "ok"; readonly contract: HostIndicators }
  | { readonly kind: "absent" }
  | { readonly kind: "unreadable"; readonly reason: string };

/** What the mod draws with when the contract gives no display block: the projector's defaults. */
export const DEFAULT_DISPLAY: Display = {
  band: true,
  collapsed: false,
  toasts: { injection: true, reload: true, message: true },
  pane_hotkey: "a",
  stale_after_seconds: 300,
};

/** `$XDG_STATE_HOME/ai-harness/indicators/host.json`, XDG's default state home under HOME. */
export function hostContractPath(
  stateHome: string | undefined,
  home: string | undefined,
): string | undefined {
  const root =
    stateHome !== undefined && stateHome !== ""
      ? stateHome
      : home !== undefined && home !== ""
        ? `${home}/.local/state`
        : undefined;
  return root === undefined ? undefined : `${root.replace(/\/$/, "")}/ai-harness/indicators/host.json`;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const ENTRY_STRINGS = ["id", "kind", "mechanism", "label", "command", "state", "since"] as const;

function entryProblem(value: unknown): string | undefined {
  if (!isObject(value)) return "an entry is not an object";
  for (const field of ENTRY_STRINGS) {
    if (typeof value[field] !== "string") return `an entry's ${field} is not a string`;
  }
  if (!isObject(value.detail)) return `entry ${String(value.id)}'s detail is not an object`;
  return undefined;
}

/** The file's text read as the contract, or why it cannot be. */
export function parseContract(text: string): Reading {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: "unreadable", reason: "host.json is not JSON" };
  }
  if (!isObject(parsed)) return { kind: "unreadable", reason: "host.json is not a JSON object" };
  if (parsed.schema !== INDICATORS_SCHEMA) {
    return {
      kind: "unreadable",
      reason: `host.json schema ${JSON.stringify(parsed.schema ?? null)} is not ${INDICATORS_SCHEMA}`,
    };
  }
  for (const field of ["written_at", "next_tick_at"] as const) {
    if (typeof parsed[field] !== "string" || Number.isNaN(Date.parse(parsed[field] as string))) {
      return { kind: "unreadable", reason: `host.json ${field} is not a time` };
    }
  }
  if (!isObject(parsed.sessions)) return { kind: "unreadable", reason: "host.json sessions is not an object" };
  for (const session of Object.values(parsed.sessions)) {
    if (!isObject(session) || !Array.isArray(session.entries)) {
      return { kind: "unreadable", reason: "a host.json session has no entries list" };
    }
    for (const entry of session.entries) {
      const problem = entryProblem(entry);
      if (problem !== undefined) return { kind: "unreadable", reason: `host.json: ${problem}` };
    }
  }
  const display = isObject(parsed.display) ? parsed.display : {};
  const toasts = isObject(display.toasts) ? display.toasts : {};
  const contract = {
    ...parsed,
    display: {
      band: display.band !== false,
      collapsed: display.collapsed === true,
      toasts: Object.fromEntries(
        Object.keys(DEFAULT_DISPLAY.toasts).map((kind) => [kind, toasts[kind] !== false]),
      ),
      pane_hotkey: typeof display.pane_hotkey === "string" ? display.pane_hotkey : "a",
      stale_after_seconds:
        typeof display.stale_after_seconds === "number"
          ? display.stale_after_seconds
          : DEFAULT_DISPLAY.stale_after_seconds,
    },
    sources: isObject(parsed.sources) ? parsed.sources : {},
    targets: isObject(parsed.targets) ? parsed.targets : {},
  } as unknown as HostIndicators;
  return { kind: "ok", contract };
}

/** A contract time in milliseconds, or undefined for none or one that does not parse. */
export function timeOf(value: string | null | undefined): number | undefined {
  if (value === null || value === undefined) return undefined;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? undefined : ms;
}
