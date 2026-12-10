import type { RenderElement } from "claude-code";

import { glyphOf } from "./glyphs.js";
import { cellsOf, cut } from "./look.js";
import { type MessageActions, messageActions, type MessageRow } from "./pane.js";
import type { Surface } from "./surface.js";

export const BAND_KEY = "aih-band";
export const TOGGLE_KEY = "aih-toggle";
export const MINIMIZE_KEY = "aih-minimize";
export const MAXIMIZE_KEY = "aih-maximize";
export const MAX_CHIPS = 3;
export const BAND_LEVEL_KEY = "band-level";
export const INBOX_PAGE_SIZE = 4;
const ROW_INDENT = 2;
/** The fewest cells of label a cut first chip keeps; below that it is counted in `+N more`. */
const MIN_CUT_CELLS = 6;
const GAP = 1;
const BRACKETS = 2;

interface Control {
  readonly key: string;
  readonly label: string;
  readonly onPress: () => void;
}

/** The band and the pane's shared size: collapsed, both are one chip counting the band's chips. */
export interface Size {
  readonly collapsed: boolean;
  readonly count: number;
  readonly onMinimize: () => void;
  readonly onMaximize: () => void;
}

export interface Chip extends Control {
  readonly dim: boolean;
}

export interface BandInbox extends MessageActions {
  readonly count: string;
  readonly detail: string;
  readonly counts: { unread: number; detail: string } | undefined;
  readonly rows: readonly MessageRow[] | undefined;
  readonly shown: number;
  readonly notice: string | undefined;
  readonly paneOpen: boolean;
  readonly onExpand: (() => void) | undefined;
  readonly onMore: (shown: number) => void;
  readonly onCollapse: (shown: number) => void;
  readonly onSummary: () => void;
  readonly onOpen: () => void;
  readonly onClose: () => void;
}

export interface BandModel {
  readonly chips: readonly Chip[];
  /** Drawn dim at the row's end when the host contract is stale: when it was written. */
  readonly staleNote?: string;
  readonly inbox?: BandInbox;
  readonly onToggle: () => void;
  readonly size: Size;
}

export const moreText = (count: number): string => `+${count} more`;

export const collapsedLabel = (count: number): string => `${glyphOf("size.maximize")} ai-harness ${count}`;

/** One row keyed `key` holding only the maximize chip. */
export function drawCollapsed(surface: Surface, key: string, size: Size): RenderElement {
  return surface.ui.Box({
    key,
    flexDirection: "row",
    children: [surface.ui.Button({ key: MAXIMIZE_KEY, label: collapsedLabel(size.count), onPress: size.onMaximize })],
  });
}

export function minimizeButton(surface: Surface, size: Size): unknown {
  return surface.ui.Button({ key: MINIMIZE_KEY, label: glyphOf("size.minimize"), onPress: size.onMinimize });
}

function indicatorsRow(surface: Surface, model: BandModel): RenderElement {
  const { Box, Text, Button } = surface.ui;
  const toggle = glyphOf("pane.toggle");
  const toggleWidth = cellsOf(toggle) + BRACKETS;
  let used = toggleWidth + GAP + cellsOf(glyphOf("size.minimize")) + BRACKETS;
  const more = glyphOf("text.more");
  const total = model.chips.length;
  const note =
    model.staleNote === undefined
      ? undefined
      : cut(model.staleNote, Math.max(0, surface.columns - used - 2 * GAP - cellsOf(moreText(total))), more);
  const room = surface.columns - (note === undefined || note === "" ? 0 : GAP + cellsOf(note));
  const shown: { chip: Chip; label: string }[] = [];
  for (let i = 0; i < Math.min(total, MAX_CHIPS); i += 1) {
    const chip = model.chips[i] as Chip;
    const after = total - i - 1;
    const reserve = after > 0 ? GAP + cellsOf(moreText(after)) : 0;
    const need = GAP + BRACKETS + cellsOf(chip.label);
    if (used + need + reserve <= room) {
      shown.push({ chip, label: chip.label });
      used += need;
      continue;
    }
    const left = room - used - reserve - GAP - BRACKETS;
    if (i === 0 && left >= MIN_CUT_CELLS) {
      shown.push({ chip, label: cut(chip.label, left, more) });
      used += GAP + BRACKETS + left;
    }
    break;
  }
  const hidden = total - shown.length;
  return Box({
    key: "aih-band:indicators",
    flexDirection: "row",
    columnGap: GAP,
    children: [
      ...(toggleWidth <= surface.columns ? [Button({ key: TOGGLE_KEY, label: toggle, onPress: model.onToggle })] : []),
      ...(used <= surface.columns ? [minimizeButton(surface, model.size)] : []),
      ...shown.map(({ chip, label }) =>
        Button({ key: chip.key, label, dimColor: chip.dim, onPress: chip.onPress }),
      ),
      ...(hidden > 0 && room > used + GAP
        ? [Text({ dimColor: true, children: cut(moreText(hidden), room - used - GAP, more) })]
        : []),
      ...(note === undefined || note === "" ? [] : [Text({ dimColor: true, children: note })]),
    ],
  });
}

const truncate = (text: string, columns: number) => cut(text, columns, glyphOf("text.more"));

function fitControls(controls: readonly Control[], columns: number): Control[] {
  return controls.filter(({ label }) => {
    const needed = GAP + BRACKETS + cellsOf(label);
    if (needed > columns) return false;
    columns -= needed;
    return true;
  });
}

const controlsWidth = (controls: readonly Control[]) =>
  controls.reduce((width, { label }) => width + GAP + BRACKETS + cellsOf(label), 0);

function summaryLine(surface: Surface, inbox: BandInbox, size?: Size): RenderElement {
  const { Box, Text, Button } = surface.ui;
  const countWidth = Math.min(cellsOf(inbox.count), Math.max(0, surface.columns - BRACKETS));
  const controls = fitControls([
    ...(inbox.onExpand === undefined ? [] : [{
      key: "band:inbox:expand",
      label: glyphOf(inbox.rows === undefined ? "control.expand" : "control.collapse"),
      onPress: inbox.onExpand,
    }]),
    { key: "band:inbox:pane", label: glyphOf("pane.toggle"), onPress: inbox.onOpen },
    ...(size === undefined ? [] : [{
      key: MINIMIZE_KEY,
      label: glyphOf("size.minimize"),
      onPress: size.onMinimize,
    }]),
    ...(inbox.paneOpen ? [{ key: "band:inbox:close", label: "x", onPress: inbox.onClose }] : []),
  ], surface.columns - countWidth - BRACKETS);
  const detailRoom = surface.columns - countWidth - BRACKETS - controlsWidth(controls) - GAP;
  const channels = inbox.counts === undefined ? "" : inbox.counts.detail;
  const fullDetail = [inbox.detail, channels].filter(Boolean).join(" | ");
  const detail = cellsOf(fullDetail) <= detailRoom ? fullDetail : truncate(inbox.detail, detailRoom);
  return Box({
    key: "aih-band:inbox",
    flexDirection: "row",
    columnGap: GAP,
    children: [
      countWidth > 0
        ? Button({ key: "chip:messages", label: truncate(inbox.count, countWidth), onPress: inbox.onExpand ?? inbox.onOpen })
        : Text({ children: truncate(inbox.count, surface.columns) }),
      ...(detail === "" ? [] : [Text({ children: detail })]),
      ...controls.map((control) => Button(control)),
    ],
  });
}

function countRows(surface: Surface, inbox: BandInbox, rows: readonly MessageRow[], budget: number): RenderElement {
  const { Box, Text, Button } = surface.ui;
  const indent = Math.min(ROW_INDENT, surface.columns - 1);
  const summary = budget > 2 ? inbox.notice ?? (inbox.counts === undefined
    ? undefined
    : `${inbox.counts.unread} unread | ${inbox.counts.detail}`) : undefined;
  const rowBudget = Math.max(0, budget - 1 - (summary === undefined ? 0 : 1));
  const page = Math.min(INBOX_PAGE_SIZE, rowBudget);
  const end = Math.min(rows.length, inbox.shown || page);
  const hidden = rows.length - end;
  const start = Math.max(0, end - rowBudget);
  const controls = fitControls([
    ...(hidden > 0 && page > 0 ? [{ key: "band-inbox:more", label: moreText(hidden), onPress: () => inbox.onMore(end + page) }] : []),
    ...(end > page ? [{ key: "band-inbox:collapse", label: "collapse", onPress: () => inbox.onCollapse(0) }] : []),
    { key: "band-inbox:summary-btn", label: "summary", onPress: inbox.onSummary },
    { key: "band-inbox:open-pane", label: `${glyphOf("pane.toggle")} pane`, onPress: inbox.onOpen },
  ], surface.columns - indent + GAP);
  return Box({
    key: "aih-band:inbox-rows",
    flexDirection: "column",
    children: [
      ...(summary === undefined ? [] : [
        Box({ key: "band-inbox:summary", children: [Text({ dimColor: true, children: truncate(summary, surface.columns) })] }),
      ]),
      ...rows.slice(start, end).map((row) => {
        const actions = fitControls(messageActions(inbox, row, "band-"), surface.columns - indent - 1);
        const label = truncate(`${row.header} | ${row.subject}`, surface.columns - indent - controlsWidth(actions));
        return Box({
          key: `band-message:${row.key}`,
          flexDirection: "row",
          paddingLeft: indent,
          columnGap: GAP,
          children: [Text({ children: label }), ...actions.map((action) => Button(action))],
        });
      }),
      Box({
        key: "band-inbox:controls",
        flexDirection: "row",
        paddingLeft: indent,
        columnGap: GAP,
        children: controls.map((control) => Button(control)),
      }),
    ],
  });
}

export function drawBand(surface: Surface, model: BandModel, maxRows = 10): RenderElement | undefined {
  if (maxRows < 1 || surface.columns < 1) return undefined;
  if (model.chips.length === 0 && model.inbox === undefined) return undefined;
  if (model.size.collapsed) return drawCollapsed(surface, BAND_KEY, model.size);
  const { Box } = surface.ui;
  const children = [];
  const showIndicators = model.chips.length > 0 && (model.inbox === undefined || maxRows > 1);
  if (showIndicators) {
    children.push(indicatorsRow(surface, model));
  }
  if (model.inbox !== undefined) {
    children.push(summaryLine(surface, model.inbox, showIndicators ? undefined : model.size));
    const budget = maxRows - children.length;
    if (model.inbox.rows !== undefined && budget > 0) {
      children.push(countRows(surface, model.inbox, model.inbox.rows, budget));
    }
  }
  return children.length === 0 ? undefined : Box({ key: BAND_KEY, flexDirection: "column", children });
}
