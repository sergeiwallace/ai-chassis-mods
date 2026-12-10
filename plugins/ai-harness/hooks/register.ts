import type { On, PluginOptions } from "claude-code";

import { BAND_KEY, drawBand } from "./components/band.js";
import { drawPane } from "./components/pane.js";
import { bandSurface, paneSurface } from "./components/surface.js";
import { hostContractPath } from "./contract.js";
import { type Host, Indicators } from "./indicators.js";
import { messagesDir } from "./messages.js";

export const PLUGIN_NAME = "ai-harness";
export const COMMAND_NAME = "aih";
export const PANE_ID = "aih";
export const PANE_TITLE = "ai-harness";
export { BAND_KEY };
export const COMMAND_FAILED_TEXT = "ai-harness: /aih could not run";

/**
 * The ai-harness mod: a
 * band row above the prompt while the session has an armed injection, a pending reload or an
 * unread message, a pane with the detail, a toast per new event, the status line where no band
 * is drawn, `/aih off|on` and `/aih min|max`.
 *
 * It only draws. Every `$` call of the mod sits in this file (the allowlist test reads them from
 * `claude plugin validate`); the rest gets a Host of plain closures, never `$`.
 *
 * @param on the engine's registrar
 * @param options the manifest's userConfig values: `ascii` draws every glyph in its ASCII form
 */
export function register(on: On, options: PluginOptions = {}) {
  const ascii = options.ascii === true;
  const indicators = new Indicators();

  on("session.start", async ($, e, next) => {
    const host: Host = {
      now: () => $.clock.now(),
      every: (ms, fn) => $.clock.every(ms, fn),
      mtime: (path) =>
        $.fs
          .stat(path)
          .then((stat) => (stat.kind === "file" ? stat.mtimeMs : undefined))
          .catch(() => undefined),
      read: (path) => $.fs.read(path).then((text) => (typeof text === "string" ? text : "")),
      storeGet: (key) => $.store.get(key),
      storeSet: (key, value) => $.store.set(key, value),
      invalidate: () => $.ui.invalidate("ui.render"),
      toast: (text) => $.ui.toast(text),
      status: (text) => $.ui.status(text),
      run: (argv, timeoutMs) => $.process.run(argv, { timeoutMs }),
      openPane: () =>
        $.ui.open({ id: PANE_ID, title: PANE_TITLE, focus: true, closeOnEscape: true }).then(() => undefined),
      closePane: () => $.ui.close({ id: PANE_ID }),
      fill: (text) => $.prompt.fill({ text, mode: "insert" }).then((filled) => filled.isFilled),
    };
    await $.command.register({
      name: "aih",
      description: "Open the ai-harness indicators pane or its Inbox, toggle Inbox rows, minimize or maximize them, or switch indicators off or on",
      argumentHint: "[off|on|min|max|inbox|messages|band]",
    });
    await $.command.register({
      name: "show-inbox",
      description: "Toggle the ai-harness Inbox pane or its band rows",
      argumentHint: "[band]",
    });
    const stateHome = await $.env.get("XDG_STATE_HOME");
    const home = await $.env.get("HOME");
    await indicators.bind(host, {
      sessionId: await $.session.id(),
      path: hostContractPath(stateHome, home),
      statusLine: e.surface === "vscode",
      messagesDir: messagesDir(stateHome, home),
      sessionName: await $.env.get("CLAUDE_CODE_SESSION_NAME"),
    });
    if (e.isInteractive) await indicators.start().catch(() => undefined);

    return next(e);
  });

  on("session.end", (_$, e, next) => {
    indicators.stop();

    return next(e);
  });

  on("command.run", { command: "aih" }, async (_$, e) => {
    const text = await indicators.command(e.args);

    return text === undefined ? {} : { text };
  }).catch(() => ({ text: COMMAND_FAILED_TEXT }));

  on("command.run", { command: "show-inbox" }, async (_$, e) => {
    const text = await indicators.command(e.args.trim().toLowerCase() === "band" ? "band" : "inbox");

    return text === undefined ? {} : { text };
  }).catch(() => ({ text: "ai-harness: /show-inbox could not run" }));

  on("ui.close", { id: PANE_ID }, async (_$, e, next) => {
    const result = await next(e);
    if (result.deny === undefined) indicators.closed();

    return result;
  }).catch((_$, e, next) => next(e));

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e);
    const model = indicators.band();
    if (model === undefined) return next(e);
    const { Box, Text, Button } = await $.ui.resolve(e);
    const band = drawBand(
      bandSurface({ Box, Text, Button }, e.props.bodyColumns, ascii),
      model,
      e.props.maxRows ?? 10,
    );
    if (band === undefined) return next(e);

    return Box({ flexDirection: "column", children: [band, await next(e)] });
  });

  on("ui.render", { component: "Pane" }, async ($, e, next) => {
    if (e.requestId !== PANE_ID) return next(e);
    const { Box, Text, Button } = await $.ui.resolve(e);
    const width = Math.max(20, e.props.bodyColumns - 1);

    return drawPane(paneSurface({ Box, Text, Button }, width, ascii), indicators.pane());
  });
}
