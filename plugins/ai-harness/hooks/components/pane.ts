import type { RenderElement } from "claude-code";

import { drawCollapsed, minimizeButton, type Size } from "./band.js";
import { glyphOf } from "./glyphs.js";
import type { Surface } from "./surface.js";

export const PANE_KEY = "aih-pane";
export const REFRESH_KEY = "refresh";
export type ViewId = "armed" | "reloads" | "messages";
export const VIEWS: readonly { id: ViewId; label: string }[] = [
  { id: "armed", label: "Armed" },
  { id: "reloads", label: "Reloads" },
  { id: "messages", label: "Messages" },
];
export const tabKey = (view: ViewId): string => `tab:${view}`;
export const rowKey = (key: string): string => `row:${key}`;
export const sectionKey = (key: string): string => `section:${key}`;
export const messageKey = (key: string): string => `message:${key}`;

export interface MessageRow {
  readonly key: string;
  /** `<glyph> <rung> <class> from <sender>, <age>`. */
  readonly header: string;
  readonly subject: string;
  /** False when the producer gave no read hint, so `[read]` has nothing to fill. */
  readonly readable: boolean;
  readonly takeable: boolean;
}

export interface Row {
  readonly key: string;
  readonly title: string;
  readonly state: string;
  readonly blocked?: string;
  readonly reason?: string;
  readonly countdown?: string;
  readonly detail: readonly (readonly [string, string])[];
  readonly dim: boolean;
}

export interface Section {
  readonly key: string;
  readonly title: string;
  readonly rows: readonly Row[];
  readonly empty: string;
}

export interface TargetRow {
  readonly key: string;
  readonly text: string;
}

export interface MessageActions {
  readonly onRead: (key: string) => void;
  readonly onTake: (key: string) => void;
  readonly onDismiss: (key: string) => void;
}

export function messageActions(model: MessageActions, row: MessageRow, prefix = "") {
  return [
    ...(row.readable ? [{ label: "read", onPress: () => model.onRead(row.key) }] : []),
    ...(row.takeable ? [{ label: "take", onPress: () => model.onTake(row.key) }] : []),
    { label: "dismiss", onPress: () => model.onDismiss(row.key) },
  ].map((action) => ({ ...action, key: `${prefix}${action.label}:${row.key}` }));
}

export interface PaneModel extends MessageActions {
  readonly view: ViewId;
  readonly notices: readonly string[];
  readonly armed: readonly Section[];
  readonly targets: readonly TargetRow[];
  readonly reloads: readonly Section[];
  readonly messages: readonly MessageRow[];
  readonly messagesSummary?: string;
  /** What the Messages view says when it lists none. */
  readonly messagesEmpty: string;
  readonly refreshing: boolean;
  readonly refreshFailure?: string;
  readonly onView: (view: ViewId) => void;
  readonly onRefresh: () => void;
  readonly size: Size;
}

function drawMessage(surface: Surface, model: PaneModel, row: MessageRow): unknown {
  const { Box, Text, Button } = surface.ui;
  return Box({
    key: messageKey(row.key),
    flexDirection: "column",
    children: [
      Text({ bold: true, children: row.header }),
      Text({ children: row.subject }),
      Box({
        key: `controls:${row.key}`,
        flexDirection: "row",
        columnGap: 1,
        children: messageActions(model, row).map((action) => Button(action)),
      }),
    ],
  });
}

function drawRow(surface: Surface, row: Row): unknown {
  const { Box, Text } = surface.ui;
  const dim = row.dim ? { dimColor: true } : {};
  const lines: unknown[] = [Text({ bold: true, ...dim, children: `${row.title}: ${row.state}` })];
  if (row.blocked !== undefined) {
    const why = row.reason === undefined ? "" : ` (${row.reason})`;
    lines.push(Text({ ...dim, children: `${glyphOf("state.blocked")} ${row.blocked}${why}` }));
  } else if (row.reason !== undefined) {
    lines.push(Text({ ...dim, children: `reason: ${row.reason}` }));
  }
  if (row.countdown !== undefined) lines.push(Text({ ...dim, children: row.countdown }));
  for (const [name, value] of row.detail) {
    lines.push(Text({ dimColor: true, children: `  ${name}: ${value}` }));
  }
  return Box({ key: rowKey(row.key), flexDirection: "column", children: lines });
}

function drawSection(surface: Surface, section: Section): unknown {
  const { Box, Text } = surface.ui;
  return Box({
    key: sectionKey(section.key),
    flexDirection: "column",
    children: [
      Text({ bold: true, children: section.title }),
      ...(section.rows.length === 0
        ? [Text({ dimColor: true, children: section.empty })]
        : section.rows.map((row) => drawRow(surface, row))),
    ],
  });
}

export function drawPane(surface: Surface, model: PaneModel): RenderElement {
  if (model.size.collapsed) return drawCollapsed(surface, PANE_KEY, model.size);
  const { Box, Text, Button } = surface.ui;
  const refresh = `${glyphOf("control.refresh")} ${model.refreshing ? "refreshing" : "refresh"}`;
  const tabs = Box({
    key: "aih-tabs",
    flexDirection: "row",
    columnGap: 1,
    children: [
      ...VIEWS.map(({ id, label }) =>
        Button({
          key: tabKey(id),
          label: id === model.view ? `${label} *` : label,
          onPress: () => model.onView(id),
        }),
      ),
      Button({ key: REFRESH_KEY, label: refresh, onPress: model.onRefresh }),
      minimizeButton(surface, model.size),
    ],
  });
  const notices = [
    ...model.notices,
    ...(model.refreshFailure === undefined ? [] : [model.refreshFailure]),
  ];
  const body =
    model.view === "armed"
      ? model.armed.map((section) => drawSection(surface, section))
      : model.view === "messages"
        ? [
          ...(model.messagesSummary === undefined
            ? []
            : [Box({ key: "messages-summary", children: [Text({ dimColor: true, children: model.messagesSummary })] })]),
          ...(model.messages.length === 0
            ? [Text({ dimColor: true, children: model.messagesEmpty })]
            : model.messages.map((row) => drawMessage(surface, model, row))),
        ]
        : [
          Box({
            key: "targets",
            flexDirection: "column",
            children: [
              Text({ bold: true, children: "Targets" }),
              ...(model.targets.length === 0
                ? [Text({ dimColor: true, children: "no reload target reported" })]
                : model.targets.map((target) => Text({ children: target.text }))),
            ],
          }),
          ...model.reloads.map((section) => drawSection(surface, section)),
        ];
  return Box({
    key: PANE_KEY,
    flexDirection: "column",
    width: surface.columns,
    children: [
      tabs,
      ...(notices.length === 0
        ? []
        : [
            Box({
              key: "notices",
              flexDirection: "column",
              children: notices.map((notice) => Text({ color: "warning", children: notice })),
            }),
          ]),
      Box({ key: `view:${model.view}`, flexDirection: "column", children: body }),
    ],
  });
}
