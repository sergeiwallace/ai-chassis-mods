import type { On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { describe, expect } from "claude-code/testing";

import { BAND_KEY, PANE_ID, PLUGIN_NAME } from "./register.js";
import waitingDraft from "./tests/fixtures/waiting-draft.json.js";
import { keyed, nodes, textOf } from "./tests/tree.js";
import {
  AIH,
  aih,
  BAND_PROPS,
  HOME,
  PANE_PROPS,
  SESSION,
  STATE_HOME,
  test,
  VIEWPORT,
  type WorldOptions,
  world,
} from "./tests/world.js";

const SIZE_KEY = "band-size";
const NAME = "worker-a1";
const COLLAPSED_CHIP = "⊞ ai-harness 1";

async function started($: Engine, on: On, options: WorldOptions = {}) {
  const w = world(on, options);
  await $.session.start(SESSION);
  await w.clock.settle();
  return w;
}

const band = ($: Engine) =>
  $.ui.mount({
    plugin: PLUGIN_NAME,
    surface: "terminal",
    component: "AbovePrompt",
    props: BAND_PROPS,
    viewport: VIEWPORT,
  });

const pane = ($: Engine) =>
  $.ui.mount({
    plugin: PLUGIN_NAME,
    surface: "terminal",
    component: "Pane",
    props: PANE_PROPS,
    requestId: PANE_ID,
    viewport: VIEWPORT,
  });

const buttonKeys = (tree: unknown) =>
  nodes(tree)
    .filter((node) => node.type === "Button")
    .map((node) => String(node.props?.key));

/** True when the tree is one line holding only the maximize chip. */
const isChip = (tree: unknown) =>
  buttonKeys(tree).length === 1 &&
  buttonKeys(tree)[0] === "aih-maximize" &&
  textOf(keyed(tree, "aih-maximize")) === COLLAPSED_CHIP;

describe("minimize and maximize", () => {
  test("should collapse the band and the pane to one chip from either one's minimize control and restore the previous view from maximize", async ($, on) => {
    await started($, on, { contract: waitingDraft });
    const row = await band($);
    await $.command.run(AIH);
    const ui = await pane($);
    await ui.press({ key: "tab:reloads" });

    await row.press({ key: "aih-minimize" });

    expect(isChip(keyed(await row.drawn(), BAND_KEY))).toBe(true);
    expect(isChip(await ui.drawn())).toBe(true);

    await ui.press({ key: "aih-maximize" });

    expect(keyed(await row.drawn(), "chip:reload:beads-ui")).toBeDefined();
    expect(keyed(await ui.drawn(), "view:reloads")).toBeDefined();

    await ui.press({ key: "aih-minimize" });

    expect(isChip(keyed(await row.drawn(), BAND_KEY))).toBe(true);
    expect(isChip(await ui.drawn())).toBe(true);
  });

  test("should collapse on /aih min and restore on /aih max", async ($, on) => {
    await started($, on, { contract: waitingDraft });
    const row = await band($);

    await $.command.run(aih("min"));

    expect(isChip(keyed(await row.drawn(), BAND_KEY))).toBe(true);

    await $.command.run(aih("max"));

    const tree = keyed(await row.drawn(), BAND_KEY);
    expect(keyed(tree, "chip:reload:beads-ui")).toBeDefined();
    expect(keyed(tree, "aih-minimize")).toBeDefined();
  });

  test("should stay collapsed after a re-render and a reload of a session of the same name that minimized it", async ($, on) => {
    const w = await started($, on, {
      contract: waitingDraft,
      env: { HOME, XDG_STATE_HOME: STATE_HOME, CLAUDE_CODE_SESSION_NAME: NAME },
      stored: { [SIZE_KEY]: { [NAME]: { collapsed: true, basis: false } } },
    });

    expect(isChip(keyed(await (await band($)).drawn(), BAND_KEY))).toBe(true);
    await w.clock.advance(10_000);
    expect(isChip(keyed(await (await band($)).drawn(), BAND_KEY))).toBe(true);

    await $.command.run(aih("max"));

    expect(w.store.get(SIZE_KEY)).toEqual({ [NAME]: { collapsed: false, basis: false } });
  });

  test("should open collapsed when the contract's display says collapsed and the session chose nothing", async ($, on) => {
    await started($, on, {
      contract: { ...waitingDraft, display: { ...waitingDraft.display, collapsed: true } },
    });

    expect(isChip(keyed(await (await band($)).drawn(), BAND_KEY))).toBe(true);
  });
});
