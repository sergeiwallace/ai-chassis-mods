import type { On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { describe, expect } from "claude-code/testing";

import { PANE_ID, PLUGIN_NAME } from "./register.js";
import many from "./tests/fixtures/many.json.js";
import otherOnly from "./tests/fixtures/other-session-only.json.js";
import reloadResults from "./tests/fixtures/reload-results.json.js";
import waitingDraft from "./tests/fixtures/waiting-draft.json.js";
import { keyed, nodes, textOf } from "./tests/tree.js";
import {
  AIH,
  BAND_PROPS,
  closeFromHost,
  exit,
  hostClosePlugin,
  OTHER_ID,
  ok,
  PANE_PROPS,
  REFRESH,
  SESSION,
  SESSION_ID,
  SURFACES,
  test,
  VIEWPORT,
  type WorldOptions,
  world,
} from "./tests/world.js";

type Surface = (typeof SURFACES)[number];

async function started($: Engine, on: On, surface: Surface, options: WorldOptions = {}) {
  const w = world(on, options);
  await $.session.start({ ...SESSION, surface });
  await w.clock.settle();
  return w;
}

const pane = ($: Engine, surface: Surface) =>
  $.ui.mount({
    plugin: PLUGIN_NAME,
    surface,
    component: "Pane",
    props: PANE_PROPS,
    requestId: PANE_ID,
    viewport: VIEWPORT,
  });

/** A band wide enough that the `many` fixture's first three chips all fit. */
const WIDE = 200;
const band = ($: Engine, surface: Surface) =>
  $.ui.mount({
    plugin: PLUGIN_NAME,
    surface,
    component: "AbovePrompt",
    props: { ...BAND_PROPS, bodyColumns: WIDE },
    viewport: { ...VIEWPORT, columns: WIDE },
  });

/** The section keys of the drawn view, in order. */
const sections = (tree: unknown) =>
  nodes(tree)
    .map((node) => String(node.props?.key ?? ""))
    .filter((key) => key.startsWith("section:"));

describe("the pane (T-2.2)", () => {
  for (const surface of SURFACES) {
    test(
      `should let Escape close the focused pane and let the band reopen it (${surface})`,
      { plugins: [hostClosePlugin] },
      async ($, on) => {
        const w = await started($, on, surface, { contract: waitingDraft });
        const ui = await band($, surface);
        await ui.press({ key: "aih-toggle" });
        expect(w.opened[0]).toMatchObject({ id: PANE_ID, focus: true, closeOnEscape: true });

        await closeFromHost($, PANE_ID);
        await ui.press({ key: "aih-toggle" });
        expect(w.opened.map((open) => open.id)).toEqual([PANE_ID, PANE_ID]);
        expect(w.closed).toEqual([PANE_ID]);
      },
    );

    test(`should open on the Armed view listing this session's entries then each other session's when /aih runs (${surface})`, async ($, on) => {
      const w = await started($, on, surface, { contract: waitingDraft });

      await $.command.run(AIH);
      const tree = await (await pane($, surface)).drawn();

      expect(w.opened.map((open) => open.id)).toEqual([PANE_ID]);
      expect(keyed(tree, "view:armed")).toBeDefined();
      expect(sections(tree)).toEqual(["section:this", `section:${OTHER_ID}`]);
      const own = textOf(keyed(tree, `row:${SESSION_ID}:reload:beads-ui`));
      expect(own).toContain("reload beads-ui: waiting");
      expect(own).toContain("waits on a draft (composer-nonempty)");
      expect(own).toContain("next in 2m");
      expect(own).toContain("loaded: 0.16.0");
      expect(own).toContain("wanted: 0.17.0 419193c");
      const other = textOf(keyed(tree, `row:${OTHER_ID}:injection:idle-nudge`));
      expect(other).toContain("goal check-in nudge: held");
      expect(other).toContain("held at a boundary (boundary-held)");
      expect(other).toContain("attempt_id: att-7f3a");
      expect(textOf(keyed(tree, `section:${OTHER_ID}`))).toContain("helper-1");
    });

    test(`should open on the chip's own view when a chip is pressed (${surface})`, async ($, on) => {
      const w = await started($, on, surface, { contract: many });
      const row = await band($, surface);

      await row.press({ key: "chip:reload:beads-ui" });
      const ui = await pane($, surface);
      expect(keyed(await ui.drawn(), "view:reloads")).toBeDefined();

      await row.press({ key: "chip:injection:idle-nudge" });
      expect(keyed(await ui.drawn(), "view:armed")).toBeDefined();
      expect(w.opened.map((open) => open.id)).toEqual([PANE_ID, PANE_ID]);
    });

    test(`should list each target's installed build and last refresh, and each session's reload state, on the Reloads view (${surface})`, async ($, on) => {
      await started($, on, surface, { contract: waitingDraft });
      await $.command.run(AIH);
      const ui = await pane($, surface);

      await ui.press({ key: "tab:reloads" });
      const tree = await ui.drawn();

      expect(textOf(keyed(tree, "targets"))).toContain(
        "beads-ui: installed 0.17.0 419193c, last refresh up-to-date at 14:28Z",
      );
      expect(textOf(keyed(tree, `row:${SESSION_ID}:reload:beads-ui`))).toContain(
        "reload beads-ui: waiting",
      );
    });

    test(`should say the reload watcher is not reporting on the Reloads view when its source is absent (${surface})`, async ($, on) => {
      await started($, on, surface, { contract: otherOnly });
      await $.command.run(AIH);
      const ui = await pane($, surface);

      await ui.press({ key: "tab:reloads" });

      expect(textOf(keyed(await ui.drawn(), "notices"))).toContain(
        "the reload watcher is not reporting (absent)",
      );
    });

    test(`should run ai-harness indicators snapshot once and redraw from the new file when refresh is pressed (${surface})`, async ($, on) => {
      let wrote: ((contract: unknown) => void) | undefined;
      const w = await started($, on, surface, {
        contract: waitingDraft,
        run: () => {
          wrote?.(reloadResults);
          return ok("{}");
        },
      });
      wrote = w.write;
      await $.command.run(AIH);
      const ui = await pane($, surface);

      await ui.press({ key: "refresh" });

      expect(w.runs).toEqual([REFRESH]);
      expect(textOf(keyed(await ui.drawn(), `row:${SESSION_ID}:reload:beads-ui`))).toContain(
        "reload beads-ui: verified",
      );
    });

    test(`should show the refresh's exit status when it fails (${surface})`, async ($, on) => {
      const w = await started($, on, surface, {
        contract: waitingDraft,
        run: () => exit(2, "Traceback\nRuntimeError: no projector"),
      });
      await $.command.run(AIH);
      const ui = await pane($, surface);

      await ui.press({ key: "refresh" });

      expect(w.runs).toEqual([REFRESH]);
      const notice = textOf(keyed(await ui.drawn(), "notices"));
      expect(notice).toContain("refresh failed: `ai-harness indicators snapshot` exited 2");
      expect(notice).toContain("RuntimeError: no projector");
    });
  }
});
