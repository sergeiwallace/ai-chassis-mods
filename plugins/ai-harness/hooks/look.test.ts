import type { On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { describe, expect } from "claude-code/testing";

import { GLYPHS, isTableGlyph } from "./components/glyphs.js";
import { CONTROL_COLOR, PRESS_CLOSE, PRESS_OPEN, pressKey } from "./components/look.js";
import { PANE_ID, PLUGIN_NAME } from "./register.js";
import many from "./tests/fixtures/many.json.js";
import waitingDraft from "./tests/fixtures/waiting-draft.json.js";
import { BROADCAST, DM, mailbox } from "./tests/inbox.js";
import { type Node, nodes, textOf } from "./tests/tree.js";
import { widthProblem } from "./tests/width.js";
import {
  AIH,
  BAND_PROPS,
  PANE_PROPS,
  SESSION,
  SURFACES,
  test,
  VIEWPORT,
  world,
} from "./tests/world.js";

type Surface = (typeof SURFACES)[number];

/** Why each Button of `tree` lacks the affordance (design § Surfaces, beads-ui D-43). */
function affordanceProblems(tree: unknown, surface: Surface): string[] {
  const problems: string[] = [];
  for (const frame of nodes(tree)) {
    const children = (frame.children ?? []) as Node[];
    children.forEach((child, at) => {
      if (child?.type !== "Button") return;
      const key = String(child.props?.key);
      const open = children[at - 1];
      const close = children[at + 1];
      if (frame.type !== "Box" || frame.props?.key !== pressKey(key)) {
        problems.push(`${key}: not in a frame keyed ${pressKey(key)}`);
      }
      if (open?.type !== "Text" || textOf(open) !== PRESS_OPEN || open.props?.color !== CONTROL_COLOR) {
        problems.push(`${key}: no opening bracket in the control colour`);
      }
      if (close?.type !== "Text" || textOf(close) !== PRESS_CLOSE || close.props?.color !== CONTROL_COLOR) {
        problems.push(`${key}: no closing bracket in the control colour`);
      }
      if (child.props?.plain !== true) problems.push(`${key}: not plain`);
      const hover = child.hover ?? (child.props?.hover as Record<string, unknown> | undefined);
      if (surface === "terminal" && hover?.inverse !== true) problems.push(`${key}: no inverse hover`);
    });
  }
  return problems;
}

/** Every tree the band and each pane view draws, for one fixture and an unread DM and broadcast. */
async function everyTree($: Engine, on: On, surface: Surface, contract: unknown) {
  const w = world(on, { contract, files: mailbox([{ ...DM, subject: "漢 café" }, BROADCAST]) });
  await $.session.start({ ...SESSION, surface });
  await w.clock.settle();
  const band = await $.ui.mount({
    plugin: PLUGIN_NAME,
    surface,
    component: "AbovePrompt",
    props: BAND_PROPS,
    viewport: VIEWPORT,
  });
  const summary = await band.drawn();
  await band.press({ key: "band:inbox:expand" });
  await $.command.run(AIH);
  const pane = await $.ui.mount({
    plugin: PLUGIN_NAME,
    surface,
    component: "Pane",
    props: PANE_PROPS,
    requestId: PANE_ID,
    viewport: VIEWPORT,
  });
  const armed = await pane.drawn();
  await pane.press({ key: "tab:reloads" });
  const reloads = await pane.drawn();
  await pane.press({ key: "tab:messages" });
  const messages = await pane.drawn();
  return [summary, await band.drawn(), armed, reloads, messages];
}

const drawnChars = (tree: unknown) =>
  [...nodes(tree).map((node) => textOf(node)).join("")].filter((char) => char > "~");

describe("the affordance (T-2.4)", () => {
  for (const surface of SURFACES) {
    for (const [name, contract] of [
      ["many", many],
      ["waiting-draft", waitingDraft],
    ] as const) {
      test(`should draw every Button of the band and each pane view between control-colour brackets in a keyed frame, plain, with the inverse hover (${surface}, ${name})`, async ($, on) => {
        const trees = await everyTree($, on, surface, contract);

        const buttons = trees.flatMap((tree) => nodes(tree).filter((node) => node.type === "Button"));
        expect(buttons.length).toBeGreaterThan(3);
        const keys = buttons.map((node) => String(node.props?.key));
        const wanted = [
          "tab:messages", `read:${DM.key}`, `dismiss:${BROADCAST.key}`,
          "chip:messages", "band:inbox:expand", `band-read:${DM.key}`, `band-dismiss:${BROADCAST.key}`,
        ];
        for (const key of wanted) {
          expect(keys, key).toContain(key);
        }
        for (const tree of trees) expect(affordanceProblems(tree, surface)).toEqual([]);
      });
    }
  }

  test("should name a bare Button that lacks the affordance", () => {
    const bare = {
      type: "Box",
      props: { key: "row" },
      children: [{ type: "Button", props: { key: "bare", label: "x" } }],
    };

    expect(affordanceProblems(bare, "terminal")).toEqual([
      "bare: not in a frame keyed press:bare",
      "bare: no opening bracket in the control colour",
      "bare: no closing bracket in the control colour",
      "bare: not plain",
      "bare: no inverse hover",
    ]);
  });
});

describe("the glyph table (T-2.4)", () => {
  test("should hold only glyphs that pass the one-cell rule, each with a one-character printable ASCII form", () => {
    for (const [id, { glyph, ascii }] of Object.entries(GLYPHS)) {
      expect(widthProblem(glyph), id).toBeUndefined();
      expect(ascii.length, id).toBe(1);
      expect(ascii >= " " && ascii <= "~", id).toBe(true);
    }
  });

  test("should refuse a wide, an ambiguous and an emoji glyph", () => {
    expect(widthProblem("漢")).toBe("U+6F22 is outside U+2000..U+27FF");
    expect(widthProblem("○")).toBe("U+25CB is East Asian wide or ambiguous");
    expect(widthProblem("☀")).toBe("U+2600 is East Asian wide or ambiguous");
    expect(widthProblem("✅")).toBe("U+2705 is East Asian wide or ambiguous");
    expect(widthProblem("ab")).toBe('"ab" is 2 code points, not one');
  });

  for (const surface of SURFACES) {
    test(`should draw only table glyphs beyond ASCII in the band and the pane (${surface})`, async ($, on) => {
      const trees = await everyTree($, on, surface, many);

      const drawn = trees.flatMap(drawnChars);
      expect(drawn.length).toBeGreaterThan(0);
      for (const char of drawn) expect(isTableGlyph(char), char).toBe(true);
    });

    test(
      `should draw every glyph in its ASCII form when the ascii option is set (${surface})`,
      { options: { ascii: true } },
      async ($, on) => {
        const trees = await everyTree($, on, surface, many);

        expect(trees.flatMap(drawnChars)).toEqual([]);
        const text = trees.map((tree) => textOf(tree)).join(" ");
        expect(text).toContain("> idle nudge");
        expect(text).toContain("m agent-mail direct from worker-b1@laptop1");
        expect(text).toContain("* buzz broadcast from helper-1@host-alpha");
      },
    );
  }
});
