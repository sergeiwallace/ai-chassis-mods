import type { On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { describe, expect } from "claude-code/testing";

import { BAND_KEY, PANE_ID, PLUGIN_NAME } from "./register.js";
import toastsOff from "./tests/fixtures/toasts-off.json.js";
import waitingDraft from "./tests/fixtures/waiting-draft.json.js";
import {
  BROADCAST,
  DM,
  inbox,
  inboxPath,
  LATER,
  type Message,
  mailbox,
  POINTER,
  readOf,
  SLUG,
  statuslinePath,
} from "./tests/inbox.js";
import { keyed, nodes, rowCells, textOf } from "./tests/tree.js";
import {
  AIH,
  aih,
  BAND_PROPS,
  closeFromHost,
  HOME,
  hostClosePlugin,
  PANE_PROPS,
  SESSION,
  SESSION_ID,
  STATE_HOME,
  SURFACES,
  test,
  VIEWPORT,
  type WorldOptions,
  world,
} from "./tests/world.js";

type Surface = (typeof SURFACES)[number];

const SEEN = `seen:${SESSION_ID}`;
const DM_TOAST = "agent-mail direct message from worker-b1@laptop1";
const DM_CHIP = "⊡ 1 direct worker-b1@laptop1 3m ago";

async function started($: Engine, on: On, surface: Surface, options: WorldOptions = {}) {
  const w = world(on, options);
  await $.session.start({ ...SESSION, surface });
  await w.clock.settle();
  return w;
}

const mountBand = ($: Engine, surface: Surface, maxRows = 10, columns = 120) =>
  $.ui.mount({
    plugin: PLUGIN_NAME,
    surface,
    component: "AbovePrompt",
    props: { ...BAND_PROPS, maxRows, bodyColumns: columns },
    viewport: { ...VIEWPORT, columns },
  });

const drawnBand = async ($: Engine, surface: Surface) => (await mountBand($, surface)).drawn();
const drawnChip = (tree: unknown) => {
  const inbox = keyed(tree, "aih-band:inbox");
  const count = textOf(keyed(inbox, "chip:messages"));
  const detail = nodes(inbox).find((node) => node.type === "Text" && !["[", "]"].includes(textOf(node)));
  return [count, textOf(detail).split(" | ")[0]].filter(Boolean).join(" ");
};

/** The pane, opened by `/aih` and switched to the Messages view. */
async function messagesPane($: Engine, surface: Surface) {
  await $.command.run(AIH);
  const ui = await $.ui.mount({
    plugin: PLUGIN_NAME,
    surface,
    component: "Pane",
    props: PANE_PROPS,
    requestId: PANE_ID,
    viewport: VIEWPORT,
  });
  await ui.press({ key: "tab:messages" });
  return ui;
}

const messageKeys = (tree: unknown) =>
  nodes(tree)
    .map((node) => String(node.props?.key ?? ""))
    .filter((key) => key.startsWith("message:"));

const withMessages = (messages: readonly Message[], extra: WorldOptions = {}): WorldOptions => ({
  ...extra,
  files: { ...mailbox(messages), ...(extra.files ?? {}) },
});

const BAND_LEVEL = `band-level:${SESSION_ID}`;
const bandMessageKeys = (tree: unknown) => nodes(tree)
  .map((node) => String(node.props?.key ?? ""))
  .filter((key) => key.startsWith("band-message:"));

describe("in-band Inbox rows", () => {
  for (const surface of SURFACES) {
    test(`should fill read and take and dismiss from the band without opening the pane (${surface})`, async ($, on) => {
      const take = "git-inbox take env-8";
      const pending = { ...LATER, key: "git-inbox:8", action: take, subject: "/exit **inert**" };
      const w = await started($, on, surface, {
        files: {
          [POINTER]: SLUG,
          [inboxPath(SLUG)]: JSON.stringify({
            schema: "aih-inbox/v1", messages: [], actions: [pending], read_hint: "inbox read <id>",
          }),
        },
      });
      const band = await mountBand($, surface, 10, 60);
      expect(textOf(keyed(await band.drawn(), "chip:messages"))).toContain("1 pending");
      await $.command.run({ ...AIH, command: "show-inbox", args: "band" });
      const row = keyed(await band.drawn(), `band-message:${pending.key}`);
      expect(row?.props?.paddingLeft).toBe(2);
      expect(rowCells(row) + 2).toBeLessThanOrEqual(60);
      expect(nodes(row).some((node) => node.type === "Markdown" || node.type === "Link")).toBe(false);
      await band.press({ key: `band-read:${pending.key}` });
      await band.press({ key: `band-take:${pending.key}` });
      await band.press({ key: `band-dismiss:${pending.key}` });
      expect(w.fills).toEqual([{ text: "inbox read 8", mode: "insert" }, { text: take, mode: "insert" }]);
      expect(w.opened).toEqual([]);
      expect(w.submits).toEqual([]);
      expect(w.commands).toEqual([]);
      expect(w.runs).toEqual([]);
      expect(keyed(await band.drawn(), BAND_KEY)).toBeUndefined();
    });

    test(`should page within maxRows, collapse and persist disclosure (${surface})`, async ($, on) => {
      const messages = Array.from({ length: 7 }, (_, index) => ({ ...DM, key: `agent-mail:${index + 1}` }));
      const w = await started($, on, surface, withMessages(messages, {
        stored: { [BAND_LEVEL]: { level: "rows", shown: 0 } },
      }));
      const band = await mountBand($, surface, 6);
      const keys = messages.map(({ key }) => `band-message:${key}`);
      expect(bandMessageKeys(await band.drawn())).toEqual(keys.slice(0, 3));
      expect(textOf(keyed(await band.drawn(), "band-inbox:summary"))).toContain("7 unread | git-inbox 0 | agent-mail 7");
      expect(textOf(keyed(await band.drawn(), "band-inbox:more"))).toBe("+4 more");
      await band.press({ key: "band-inbox:more" });
      expect(bandMessageKeys(await band.drawn())).toEqual(keys.slice(3, 6));
      expect(w.store.get(BAND_LEVEL)).toEqual({ level: "rows", shown: 6 });
      await band.press({ key: "band-inbox:collapse" });
      expect(bandMessageKeys(await band.drawn())).toEqual(keys.slice(0, 3));
      await band.press({ key: "band-inbox:summary-btn" });
      expect(keyed(await band.drawn(), "aih-band:inbox-rows")).toBeUndefined();
      expect(w.store.get(BAND_LEVEL)).toEqual({ level: "summary", shown: 0 });
      await $.command.run(aih("band"));
      expect(bandMessageKeys(await band.drawn())).toEqual(keys.slice(0, 3));
      expect(w.opened).toEqual([]);
    });
  }
});

describe("message toasts and the chip (T-3.2)", () => {
  for (const surface of SURFACES) {
    test(`should toast once naming the rung, class and sender and draw the message chip when the inbox gains a key this session has not seen (${surface})`, async ($, on) => {
      const w = await started($, on, surface, withMessages([DM]));

      expect(w.toasts).toEqual([DM_TOAST]);
      expect(drawnChip(await drawnBand($, surface))).toBe(DM_CHIP);

      await w.clock.advance(6_000);
      w.put(inboxPath(SLUG), inbox([DM]));
      await w.clock.advance(6_000);
      expect(w.toasts).toEqual([DM_TOAST]);

      w.put(inboxPath(SLUG), inbox([LATER, DM]));
      await w.clock.advance(6_000);
      expect(w.toasts).toEqual([DM_TOAST, "git-inbox direct message from builder1@box-c1"]);
      expect(drawnChip(await drawnBand($, surface))).toBe(
        "⊡ 2 direct builder1@box-c1 just now",
      );
      expect(w.store.get(SEEN)).toEqual(["agent-mail:1234", "git-inbox:7"]);
    });

    test(`should not toast a key again after a hooks reload when the session's store holds it (${surface})`, async ($, on) => {
      const w = await started($, on, surface, withMessages([DM], { stored: { [SEEN]: [DM.key] } }));

      await w.clock.advance(6_000);

      expect(w.toasts).toEqual([]);
      expect(drawnChip(await drawnBand($, surface))).toBe(DM_CHIP);
    });

    test(`should draw the inbox below indicators and name its latest sender even when a DM is also unread (${surface})`, async ($, on) => {
      const latest = { ...BROADCAST, filed_at: LATER.filed_at };
      await started($, on, surface, withMessages([latest, DM], { contract: waitingDraft }));

      const tree = await drawnBand($, surface);
      const chips = nodes(keyed(tree, "aih-band:indicators"))
        .filter((node) => node.type === "Button" && String(node.props?.key).startsWith("chip:"))
        .map((node) => textOf(node));

      expect(chips).toEqual(["⟳ reload beads-ui waits on a draft next in 2m"]);
      expect(drawnChip(tree)).toBe("⁂ 2 broadcast helper-1@host-alpha just now");
    });

    test(
      `should expand messages in the band and open the optional Messages pane on request (${surface})`,
      { plugins: [hostClosePlugin] },
      async ($, on) => {
        const w = await started($, on, surface, withMessages([DM]));
        const band = await mountBand($, surface);

        await band.press({ key: "chip:messages" });
        expect(w.opened).toEqual([]);
        expect(keyed(await band.drawn(), `band-message:${DM.key}`)).toBeDefined();
        await band.press({ key: "band:inbox:pane" });
        const pane = await $.ui.mount({
          plugin: PLUGIN_NAME,
          surface,
          component: "Pane",
          props: PANE_PROPS,
          requestId: PANE_ID,
          viewport: VIEWPORT,
        });

        expect(w.opened.map((open) => open.id)).toEqual([PANE_ID]);
        expect(messageKeys(await pane.drawn())).toEqual([`message:${DM.key}`]);
        expect(keyed(await band.drawn(), "band:inbox:close")).toBeDefined();
        await closeFromHost($, PANE_ID);
        expect(keyed(await band.drawn(), "band:inbox:close")).toBeUndefined();
      },
    );

    test(`should raise no message toast but still draw the chip when the contract switches message toasts off (${surface})`, async ($, on) => {
      const messageOff = {
        ...toastsOff,
        display: { ...toastsOff.display, toasts: { ...toastsOff.display.toasts, message: false } },
      };
      const w = await started($, on, surface, withMessages([DM], { contract: messageOff }));

      expect(w.toasts).toEqual([]);
      expect(drawnChip(await drawnBand($, surface))).toBe(DM_CHIP);
    });

    test(`should draw the chip from the status-line record when the notifier wrote no inbox list (${surface})`, async ($, on) => {
      const record = {
        class: "direct",
        count: 2,
        filed_at: "2026-10-25T14:27Z",
        glyph: "📬",
        rung: "agent-mail",
        sender: "worker-b1@laptop1",
        text: "DM",
      };
      const w = await started($, on, surface, {
        files: { [POINTER]: `${SLUG}\n`, [statuslinePath(SLUG)]: `${JSON.stringify(record)}\n` },
      });

      expect(drawnChip(await drawnBand($, surface))).toBe(
        "⊡ 2 direct worker-b1@laptop1 3m ago",
      );
      expect(w.toasts).toEqual([]);
      const band = await mountBand($, surface);
      expect(keyed(await band.drawn(), "band:inbox:expand")).toBeUndefined();
      await band.press({ key: "chip:messages" });
      expect(w.opened.map((open) => open.id)).toEqual([PANE_ID]);

      w.put(statuslinePath(SLUG), "");
      await w.clock.advance(6_000);
      expect(keyed(await drawnBand($, surface), BAND_KEY)).toBeUndefined();
    });
  }
});

describe("the Messages view (T-3.2)", () => {
  test("should toggle Messages from /show-inbox and switch from another open tab", async ($, on) => {
    const w = await started($, on, "terminal", withMessages([DM]));
    const show = { ...AIH, command: "show-inbox" };
    await $.command.run(show);
    const ui = await $.ui.mount({
      plugin: PLUGIN_NAME,
      surface: "terminal",
      component: "Pane",
      props: PANE_PROPS,
      requestId: PANE_ID,
      viewport: VIEWPORT,
    });
    expect(messageKeys(await ui.drawn())).toEqual([`message:${DM.key}`]);
    expect(w.opened.map((open) => open.id)).toEqual([PANE_ID]);

    await $.command.run(show);
    expect(w.closed).toEqual([PANE_ID]);
    await $.command.run(AIH);
    expect(keyed(await ui.drawn(), "view:armed")).toBeDefined();
    await $.command.run(show);
    expect(keyed(await ui.drawn(), "view:messages")).toBeDefined();
    expect(w.closed).toEqual([PANE_ID]);

    await $.command.run(aih("inbox"));
    expect(w.closed).toEqual([PANE_ID, PANE_ID]);
    await $.command.run(aih("messages"));
    expect(keyed(await ui.drawn(), "view:messages")).toBeDefined();
  });

  test("should show all channels and dedupe pending actions, including actions outside the unread list", async ($, on) => {
    const envelope = "2026-10-25T1431Z-builder1-a1b2";
    const claim = `git-inbox take ${envelope}`;
    const pending = {
      ...LATER,
      key: "git-inbox:8",
      subject: "Take the pending handoff",
      envelope_id: envelope,
      action: `\u0000${claim}\u001b`,
    };
    const unreadAction = {
      ...LATER,
      envelope_id: envelope,
      take_hint: `/git-inbox-take ${envelope}`,
    };
    const w = await started($, on, "terminal", {
      files: {
        [POINTER]: `${SLUG}\n`,
        [inboxPath(SLUG)]: JSON.stringify({
          schema: "aih-inbox/v1",
          messages: [{ ...LATER, read_hint: "inbox read <id>" }, DM, BROADCAST],
          actions: [unreadAction, pending, pending],
          read_hint: "agent-mail-notifier read <id>",
          truncated: 2,
        }),
      },
    });
    const ui = await messagesPane($, "terminal");
    const tree = await ui.drawn();
    expect(messageKeys(tree)).toEqual([LATER, DM, BROADCAST, pending].map(({ key }) => `message:${key}`));
    expect(textOf(keyed(tree, "messages-summary"))).toBe(
      "5 unread | git-inbox 1 | agent-mail 1 | buzz 1 | unlisted 2 | 2 pending",
    );
    for (const [message, age] of [[LATER, "just now"], [DM, "3m ago"], [BROADCAST, "20m ago"]] as const) {
      const row = textOf(keyed(tree, `message:${message.key}`));
      expect(row).toContain(`${message.rung} ${message.class} from ${message.sender}, ${age}`);
      expect(row).toContain(message.subject);
    }
    expect(textOf(keyed(tree, `take:${pending.key}`))).toContain("take");
    expect(textOf(keyed(tree, `message:${pending.key}`))).toContain(pending.subject);
    await ui.press({ key: `take:${pending.key}` });
    await ui.press({ key: `take:${LATER.key}` });
    await ui.press({ key: `read:${LATER.key}` });
    expect(w.fills).toEqual([
      { text: claim, mode: "insert" },
      { text: unreadAction.take_hint, mode: "insert" },
      { text: "inbox read 7", mode: "insert" },
    ]);
    expect(w.submits).toEqual([]);
    expect(w.commands).toEqual([]);
    expect(w.runs).toEqual([]);
    expect(w.store.get(SEEN)).toEqual([LATER.key, DM.key, BROADCAST.key]);
  });

  test("should show a legacy inbox while rejecting unrelated, mismatched and multi-command take hints", async ($, on) => {
    const inline = { ...LATER, key: "git-inbox:10", action: "inbox take env-10" };
    const messages = [
      { ...LATER, action: "git-inbox take valid\n/exit" },
      { ...LATER, key: "git-inbox:9", envelope_id: "expected", action: "inbox take other" },
      { ...DM, action: "agent-mail-notifier ack 1234" },
      inline,
    ];
    const w = await started($, on, "terminal", {
      files: {
        [POINTER]: `${SLUG}\n`,
        [inboxPath(SLUG)]: JSON.stringify({ schema: "aih-inbox/v1", messages, read_hint: "inbox read <id>" }),
      },
    });
    const ui = await messagesPane($, "terminal");
    const tree = await ui.drawn();
    expect(messageKeys(tree)).toEqual(messages.map(({ key }) => `message:${key}`));
    for (const message of messages.slice(0, -1)) {
      expect(keyed(tree, `take:${message.key}`)).toBeUndefined();
      expect(keyed(tree, `read:${message.key}`)).toBeDefined();
    }
    await ui.press({ key: `take:${inline.key}` });
    expect(w.fills).toEqual([{ text: inline.action, mode: "insert" }]);
    expect(w.submits).toEqual([]);
  });

  for (const surface of SURFACES) {
    test(`should list each message newest first with its rung, class, sender, age and subject (${surface})`, async ($, on) => {
      await started($, on, surface, withMessages([DM, BROADCAST]));

      const tree = await (await messagesPane($, surface)).drawn();

      expect(messageKeys(tree)).toEqual([`message:${DM.key}`, `message:${BROADCAST.key}`]);
      const row = textOf(keyed(tree, `message:${DM.key}`));
      expect(row).toContain("agent-mail direct from worker-b1@laptop1, 3m ago");
      expect(row).toContain(DM.subject);
    });

    test(`should fill the prompt with read_hint and submit nothing when read is pressed (${surface})`, async ($, on) => {
      const w = await started($, on, surface, withMessages([DM]));
      const ui = await messagesPane($, surface);

      await ui.press({ key: `read:${DM.key}` });

      expect(w.fills).toEqual([{ text: readOf(DM), mode: "insert" }]);
      expect(w.submits).toEqual([]);
      expect(w.commands).toEqual([]);
      expect(w.runs).toEqual([]);
    });

    test(`should fill the read hint with the id of the message whose read is pressed (${surface})`, async ($, on) => {
      const w = await started($, on, surface, withMessages([DM, BROADCAST]));
      const ui = await messagesPane($, surface);

      await ui.press({ key: `read:${BROADCAST.key}` });

      expect(w.fills).toEqual([{ text: "agent-mail-notifier read 88", mode: "insert" }]);
      expect(w.submits).toEqual([]);
    });

    test(`should say so in the pane when the prompt box does not take the read hint (${surface})`, async ($, on) => {
      await started($, on, surface, withMessages([DM], { fillTaken: false }));
      const ui = await messagesPane($, surface);

      await ui.press({ key: `read:${DM.key}` });

      expect(textOf(keyed(await ui.drawn(), "notices"))).toContain(
        `the prompt box did not take \`${readOf(DM)}\``,
      );
    });

    test(`should take a dismissed message out of the chip and the list until a newer message arrives (${surface})`, async ($, on) => {
      const w = await started($, on, surface, withMessages([DM, BROADCAST]));
      const ui = await messagesPane($, surface);

      await ui.press({ key: `dismiss:${DM.key}` });

      expect(messageKeys(await ui.drawn())).toEqual([`message:${BROADCAST.key}`]);
      expect(drawnChip(await drawnBand($, surface))).toBe(
        "⁂ 1 broadcast helper-1@host-alpha 20m ago",
      );

      await ui.press({ key: `dismiss:${BROADCAST.key}` });
      await w.clock.advance(6_000);
      expect(messageKeys(await ui.drawn())).toEqual([]);
      expect(keyed(await drawnBand($, surface), BAND_KEY)).toBeUndefined();

      w.put(inboxPath(SLUG), inbox([LATER, DM, BROADCAST]));
      await w.clock.advance(6_000);
      expect(messageKeys(await ui.drawn())).toEqual([
        `message:${LATER.key}`,
        `message:${DM.key}`,
        `message:${BROADCAST.key}`,
      ]);
      expect(drawnChip(await drawnBand($, surface))).toBe(
        "⊡ 3 direct builder1@box-c1 just now",
      );
    });

    test(`should keep a message dismissed after a hooks reload (${surface})`, async ($, on) => {
      const w = await started(
        $,
        on,
        surface,
        withMessages([DM], { stored: { [SEEN]: [DM.key], [`dismissed:${SESSION_ID}`]: [DM.key] } }),
      );

      await w.clock.advance(6_000);

      expect(keyed(await drawnBand($, surface), BAND_KEY)).toBeUndefined();
      expect(messageKeys(await (await messagesPane($, surface)).drawn())).toEqual([]);
    });

    test(`should draw a subject holding Markdown, a URL or a slash command as plain Text and make no command, prompt or process call (${surface})`, async ($, on) => {
      const subject = "/exit **now** [open](https://evil.example/x) `rm -r ~` <b>hi</b>";
      const hostile: Message = { ...DM, subject, sender: "[me](https://evil.example)" };
      const w = await started($, on, surface, withMessages([hostile]));
      const ui = await messagesPane($, surface);
      const tree = await ui.drawn();

      const subjectNodes = nodes(tree).filter((node) => textOf(node) === subject);
      expect(subjectNodes.map((node) => node.type)).toEqual(["Text"]);
      const types = new Set(nodes(tree).map((node) => node.type));
      expect(types.has("Markdown")).toBe(false);
      expect(types.has("Link")).toBe(false);
      expect(nodes(await drawnBand($, surface)).some((node) => node.type === "Markdown")).toBe(false);

      await ui.press({ key: `read:${DM.key}` });
      await ui.press({ key: `dismiss:${DM.key}` });
      await w.clock.advance(6_000);

      expect(w.fills).toEqual([{ text: readOf(DM), mode: "insert" }]);
      expect(w.submits).toEqual([]);
      expect(w.commands).toEqual([]);
      expect(w.runs).toEqual([]);
      expect(w.toasts.join(" ")).not.toContain("evil.example/x");
    });
  }
});

describe("the session's slug (T-3.2)", () => {
  for (const surface of SURFACES) {
    test(`should resolve the slug from CLAUDE_CODE_SESSION_NAME when the slug pointer is absent (${surface})`, async ($, on) => {
      const w = await started($, on, surface, {
        env: { HOME, XDG_STATE_HOME: STATE_HOME, CLAUDE_CODE_SESSION_NAME: "worker-z9" },
        files: { [inboxPath("worker-z9")]: inbox([DM]) },
      });

      expect(w.toasts).toEqual([DM_TOAST]);
      expect(drawnChip(await drawnBand($, surface))).toBe(DM_CHIP);
    });

    test(`should draw no message chip and say so in the pane when there is neither a pointer nor a session name (${surface})`, async ($, on) => {
      const w = await started($, on, surface, { files: { [inboxPath(SLUG)]: inbox([DM]) } });

      expect(keyed(await drawnBand($, surface), "chip:messages")).toBeUndefined();
      expect(w.toasts).toEqual([]);
      expect(textOf(keyed(await (await messagesPane($, surface)).drawn(), "notices"))).toContain(
        "messages unavailable: this session has no slug (no sessions/<id>.slug pointer, and CLAUDE_CODE_SESSION_NAME is not set)",
      );
    });

    test(`should refuse a slug that is not a plain name and read no file by it (${surface})`, async ($, on) => {
      const w = await started($, on, surface, {
        env: { HOME, XDG_STATE_HOME: STATE_HOME, CLAUDE_CODE_SESSION_NAME: "../../x" },
        files: { [POINTER]: "../evil\n" },
      });

      expect(keyed(await drawnBand($, surface), "chip:messages")).toBeUndefined();
      expect(w.reads.filter((path) => path.includes("evil") || path.includes("/x."))).toEqual([]);
      expect(textOf(keyed(await (await messagesPane($, surface)).drawn(), "notices"))).toContain(
        "messages unavailable: this session has no slug",
      );
    });

    test(`should name the reason in the pane and draw no chip when the inbox is not aih-inbox/v1 (${surface})`, async ($, on) => {
      await started($, on, surface, {
        files: { [POINTER]: `${SLUG}\n`, [inboxPath(SLUG)]: '{"schema": "aih-inbox/v2", "messages": []}\n' },
      });

      expect(keyed(await drawnBand($, surface), "chip:messages")).toBeUndefined();
      expect(textOf(keyed(await (await messagesPane($, surface)).drawn(), "notices"))).toContain(
        `messages unavailable: ${SLUG}.inbox.json schema "aih-inbox/v2" is not aih-inbox/v1`,
      );
    });
  }
});
