import type { Engine } from "claude-code/testing";
import { describe, expect } from "claude-code/testing";

import { BAND_KEY, PLUGIN_NAME } from "./register.js";
import many from "./tests/fixtures/many.json.js";
import otherOnly from "./tests/fixtures/other-session-only.json.js";
import waitingDraft from "./tests/fixtures/waiting-draft.json.js";
import { keyed } from "./tests/tree.js";
import { aih, BAND_PROPS, SESSION, SESSION_ID, test, VIEWPORT, world } from "./tests/world.js";

const DRAFT_TOAST = "reload beads-ui is waiting for the prompt box to clear";

const drawnBand = async ($: Engine) =>
  (
    await $.ui.mount({
      plugin: PLUGIN_NAME,
      surface: "terminal",
      component: "AbovePrompt",
      props: BAND_PROPS,
      viewport: VIEWPORT,
    })
  ).drawn();

describe("the off switch (T-2.5)", () => {
  test("should draw nothing and raise no toast for the rest of the session after /aih off, and resume on /aih on", async ($, on) => {
    const w = world(on, { contract: waitingDraft });
    await $.session.start(SESSION);
    await w.clock.settle();
    expect(keyed(await drawnBand($), BAND_KEY)).toBeDefined();
    expect(w.toasts).toEqual([DRAFT_TOAST]);

    await $.command.run(aih("off"));
    const readsWhenOff = w.reads.length;
    w.write(many);
    await w.clock.advance(30_000);

    expect(keyed(await drawnBand($), BAND_KEY)).toBeUndefined();
    expect(w.toasts).toEqual([DRAFT_TOAST]);
    expect(w.reads.length).toBe(readsWhenOff);
    expect(await $.command.run(aih(""))).toMatchObject({
      text: "ai-harness indicators are off for this session; /aih on turns them back on.",
    });
    expect(w.opened).toEqual([]);

    await $.command.run(aih("on"));
    await w.clock.settle();

    expect(keyed(await drawnBand($), BAND_KEY)).toBeDefined();
    expect(w.toasts).toEqual([
      DRAFT_TOAST,
      "compact is waiting for the prompt box to clear",
      "reload ai-harness is waiting for the prompt box to clear",
    ]);
  });

  test("should stay off after a hooks reload when the session switched it off", async ($, on) => {
    const w = world(on, { contract: waitingDraft, stored: { [`off:${SESSION_ID}`]: true } });
    await $.session.start(SESSION);
    await w.clock.advance(10_000);

    expect(keyed(await drawnBand($), BAND_KEY)).toBeUndefined();
    expect(w.toasts).toEqual([]);
    expect(w.reads).toEqual([]);
  });
});

describe("the status line where no band is drawn (T-2.5)", () => {
  test("should set one summary line on VS Code and clear it when nothing is left to show", async ($, on) => {
    const w = world(on, { contract: waitingDraft });
    await $.session.start({ ...SESSION, surface: "vscode" });
    await w.clock.settle();

    expect(w.statuses).toEqual(["ai-harness: ⟳ reload beads-ui waits on a draft next in 2m"]);

    w.write(otherOnly);
    await w.clock.advance(6_000);

    expect(w.statuses).toEqual([
      "ai-harness: ⟳ reload beads-ui waits on a draft next in 2m",
      undefined,
    ]);
  });

  test("should count the entries past the first on the VS Code status line", async ($, on) => {
    const w = world(on, { contract: many });
    await $.session.start({ ...SESSION, surface: "vscode" });
    await w.clock.settle();

    expect(w.statuses.at(-1)).toBe("ai-harness: ⇢ idle nudge held at a boundary (+4 more)");
  });

  test("should set no status line on the terminal, where the band draws", async ($, on) => {
    const w = world(on, { contract: waitingDraft });
    await $.session.start(SESSION);
    await w.clock.advance(6_000);

    expect(w.statuses).toEqual([]);
  });
});
