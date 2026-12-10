import type { On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { describe, expect } from "claude-code/testing";

import reloadResults from "./tests/fixtures/reload-results.json.js";
import toastsOff from "./tests/fixtures/toasts-off.json.js";
import waitingDraft from "./tests/fixtures/waiting-draft.json.js";
import { SESSION, SESSION_ID, test, type WorldOptions, world } from "./tests/world.js";

const DRAFT_TOAST = "reload beads-ui is waiting for the prompt box to clear";
const TOASTED = `toasted:${SESSION_ID}`;

async function started($: Engine, on: On, options: WorldOptions = {}) {
  const w = world(on, options);
  await $.session.start(SESSION);
  await w.clock.settle();
  return w;
}

describe("toasts (T-2.3)", () => {
  test("should toast once that the mechanism waits for the prompt box when an entry first waits on a draft", async ($, on) => {
    const w = await started($, on, { contract: waitingDraft });

    expect(w.toasts).toEqual([DRAFT_TOAST]);
    await w.clock.advance(12_000);
    w.write(waitingDraft);
    await w.clock.advance(6_000);

    expect(w.toasts).toEqual([DRAFT_TOAST]);
    expect(w.store.get(TOASTED)).toEqual(["reload:beads-ui|draft"]);
  });

  test("should not toast an entry id again after a hooks reload when the session's store holds it", async ($, on) => {
    const w = await started($, on, {
      contract: waitingDraft,
      stored: { [TOASTED]: ["reload:beads-ui|draft"] },
    });

    await w.clock.advance(6_000);

    expect(w.toasts).toEqual([]);
  });

  test("should toast once each when a reload reaches verified or gave-up", async ($, on) => {
    const w = await started($, on, { contract: waitingDraft });

    await w.clock.advance(1_000);
    w.write(reloadResults);
    await w.clock.advance(6_000);
    w.write(reloadResults);
    await w.clock.advance(6_000);

    expect(w.toasts).toEqual([
      DRAFT_TOAST,
      "reload beads-ui: verified",
      "reload ai-harness: gave up",
    ]);
  });

  test("should raise no toast of a kind the contract's display switches off", async ($, on) => {
    const w = await started($, on, { contract: toastsOff });

    await w.clock.advance(6_000);

    expect(w.toasts).toEqual([]);
  });

  test("should raise the toasts of the kind left on when only the other kind is switched off", async ($, on) => {
    const injectionOn = {
      ...toastsOff,
      display: { ...toastsOff.display, toasts: { ...toastsOff.display.toasts, injection: true } },
    };
    const w = await started($, on, { contract: injectionOn });

    expect(w.toasts).toEqual(["compact is waiting for the prompt box to clear"]);
  });
});
