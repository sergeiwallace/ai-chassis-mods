import type { On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { describe, expect } from "claude-code/testing";

import { BAND_KEY, PANE_ID, PLUGIN_NAME } from "./register.js";
import many from "./tests/fixtures/many.json.js";
import otherOnly from "./tests/fixtures/other-session-only.json.js";
import waitingDraft from "./tests/fixtures/waiting-draft.json.js";
import { DM, mailbox } from "./tests/inbox.js";
import { keyed, nodes, rowCells, textOf } from "./tests/tree.js";
import {
  AIH,
  BAND_PROPS,
  PANE_PROPS,
  SESSION,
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

const band = ($: Engine, surface: Surface, columns = 120, hasSurvey = false) =>
  $.ui.mount({
    plugin: PLUGIN_NAME,
    surface,
    component: "AbovePrompt",
    props: { ...BAND_PROPS, bodyColumns: columns, hasSurvey },
    viewport: { ...VIEWPORT, columns },
  });

const drawnBand = async ($: Engine, surface: Surface, columns = 120, hasSurvey = false) =>
  (await band($, surface, columns, hasSurvey)).drawn();

/** The band's chips, in the order drawn. */
const chipKeys = (tree: unknown) =>
  nodes(keyed(tree, BAND_KEY))
    .filter((node) => node.type === "Button" && String(node.props?.key).startsWith("chip:"))
    .map((node) => String(node.props?.key));

/** The priority order of the `many` fixture's chips (design § Surfaces). */
const MANY_ORDER = [
  "chip:injection:idle-nudge",
  "chip:injection:compact",
  "chip:reload:beads-ui",
  "chip:reload:ai-harness",
  "chip:check-in:goal",
];

describe("the band row (T-2.1)", () => {
  for (const surface of SURFACES) {
    test(`should name the label, the wait and a countdown to next_check_at beside the pane toggle when an entry waits on a draft (${surface})`, async ($, on) => {
      const w = await started($, on, surface, { contract: waitingDraft });

      const row = keyed(await drawnBand($, surface), BAND_KEY);

      expect(row?.props?.flexDirection).toBe("column");
      expect(keyed(row, "aih-band:indicators")?.props?.flexDirection).toBe("row");
      expect(keyed(row, "aih-toggle")?.type).toBe("Button");
      const chip = keyed(row, "chip:reload:beads-ui");
      expect(textOf(chip)).toBe("⟳ reload beads-ui waits on a draft next in 2m");
      await w.clock.advance(31_000);
      expect(textOf(keyed(await drawnBand($, surface), "chip:reload:beads-ui"))).toBe(
        "⟳ reload beads-ui waits on a draft next in 59s",
      );
    });

    test(`should keep the inbox on its own row even when indicator chips fill their row (${surface})`, async ($, on) => {
      await started($, on, surface, { contract: many, files: mailbox([DM]) });
      const tree = await drawnBand($, surface, 40);
      const indicators = keyed(tree, "aih-band:indicators");
      const inbox = keyed(tree, "aih-band:inbox");

      expect(keyed(indicators, "chip:messages")).toBeUndefined();
      expect(keyed(inbox, "chip:messages")).toBeDefined();
      expect(inbox?.props?.flexDirection).toBe("row");
      expect(rowCells(indicators)).toBeLessThanOrEqual(40);
      expect(rowCells(inbox)).toBeLessThanOrEqual(40);
    });

    test(`should return the tree beneath unchanged when the session has no entry (${surface})`, async ($, on) => {
      await started($, on, surface, { contract: otherOnly });

      const drawn = (await drawnBand($, surface)) as { props?: { key?: unknown } };

      expect(drawn.props?.key).toBe("engine-band");
      expect(keyed(drawn, BAND_KEY)).toBeUndefined();
    });

    test(`should return the tree beneath unchanged when no contract has been written (${surface})`, async ($, on) => {
      await started($, on, surface);

      const drawn = (await drawnBand($, surface)) as { props?: { key?: unknown } };

      expect(drawn.props?.key).toBe("engine-band");
      expect(keyed(drawn, BAND_KEY)).toBeUndefined();
    });

    test(`should yield to a survey (${surface})`, async ($, on) => {
      await started($, on, surface, { contract: waitingDraft });

      const drawn = (await drawnBand($, surface, 120, true)) as { props?: { key?: unknown } };

      expect(drawn.props?.key).toBe("engine-band");
      expect(keyed(drawn, BAND_KEY)).toBeUndefined();
    });

    for (const columns of [40, 80, 120]) {
      test(`should draw the chips that fit in priority order and +N more for the rest at ${columns} columns (${surface})`, async ($, on) => {
        await started($, on, surface, { contract: many });

        const tree = await drawnBand($, surface, columns);
        const row = keyed(tree, BAND_KEY);
        const shown = chipKeys(tree);

        expect(shown.length).toBeGreaterThan(0);
        expect(shown.length).toBeLessThanOrEqual(3);
        expect(shown).toEqual(MANY_ORDER.slice(0, shown.length));
        expect(textOf(row)).toContain(`+${MANY_ORDER.length - shown.length} more`);
        expect(rowCells(row)).toBeLessThanOrEqual(columns);
      });
    }

    test(`should draw every chip dim with the contract's written time once the clock passes next_tick_at plus stale_after_seconds (${surface})`, async ($, on) => {
      const w = await started($, on, surface, { contract: waitingDraft });
      const live = keyed(await drawnBand($, surface), "chip:reload:beads-ui");
      expect(live?.props?.dimColor === true).toBe(false);

      await w.clock.advance(7 * 60_000 + 1_000);

      const row = keyed(await drawnBand($, surface), BAND_KEY);
      const chips = nodes(row).filter((node) => String(node.props?.key).startsWith("chip:"));
      expect(chips.length).toBe(1);
      for (const chip of chips) expect(chip.props?.dimColor).toBe(true);
      expect(textOf(row)).toContain("not refreshed since 14:30Z");
    });

    test(`should draw no armed chip and name the reason in the pane when the contract's schema is unknown (${surface})`, async ($, on) => {
      await started($, on, surface, {
        contractText: JSON.stringify({ ...waitingDraft, schema: "aih-indicators/v2" }),
      });

      expect(keyed(await drawnBand($, surface), BAND_KEY)).toBeUndefined();
      await $.command.run(AIH);
      const pane = await $.ui.mount({
        plugin: PLUGIN_NAME,
        surface,
        component: "Pane",
        props: PANE_PROPS,
        requestId: PANE_ID,
        viewport: VIEWPORT,
      });
      expect(textOf(keyed(await pane.drawn(), "notices"))).toContain(
        'indicators unavailable: host.json schema "aih-indicators/v2" is not aih-indicators/v1',
      );
    });

    test(`should draw no armed chip and name the reason in the pane when the contract is not JSON (${surface})`, async ($, on) => {
      await started($, on, surface, { contractText: "{ half written" });

      expect(keyed(await drawnBand($, surface), BAND_KEY)).toBeUndefined();
      await $.command.run(AIH);
      const pane = await $.ui.mount({
        plugin: PLUGIN_NAME,
        surface,
        component: "Pane",
        props: PANE_PROPS,
        requestId: PANE_ID,
        viewport: VIEWPORT,
      });
      expect(textOf(keyed(await pane.drawn(), "notices"))).toContain(
        "indicators unavailable: host.json is not JSON",
      );
    });
  }
});

describe("the band beside another plugin's (T-2.1)", () => {
  for (const surface of SURFACES) {
    test(
      `should draw this row and the tree of a plugin beneath when both draw (${surface})`,
      {
        plugins: [
          {
            name: "beneath",
            tier: "append",
            register(on) {
              on("ui.render", { component: "AbovePrompt" }, async ($, e) => {
                const { Box, Text } = await $.ui.resolve(e);
                return Box({ key: "beneath-row", children: [Text({ children: "beneath" })] });
              });
            },
          },
        ],
      },
      async ($, on) => {
        await started($, on, surface, { contract: waitingDraft });

        const tree = await drawnBand($, surface);

        expect(keyed(tree, BAND_KEY)).toBeDefined();
        expect(keyed(tree, "beneath-row")).toBeDefined();
        expect(textOf(keyed(tree, "beneath-row"))).toBe("beneath");
      },
    );
  }
});
