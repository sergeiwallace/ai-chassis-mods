import { asciiOf, isTableGlyph } from "./glyphs.js";

/** The theme key the brackets of every pressable element are drawn in. */
export const CONTROL_COLOR = "claude";
export const PRESS_OPEN = "[";
export const PRESS_CLOSE = "]";
/** What the pointer over a pressable element changes, on a surface that draws hover. */
export const PRESS_HOVER = { inverse: true } as const;

// biome-ignore lint/suspicious/noExplicitAny: element props differ per element kind
type Props = Record<string, any>;
// biome-ignore lint/suspicious/noExplicitAny: the engine's constructors, any element kind
export type Ctor = (props: any) => any;

export interface Ui {
  readonly Box: Ctor;
  readonly Text: Ctor;
  readonly Button: Ctor;
}

/** The key of the frame around the Button keyed `key`. */
export const pressKey = (key: string): string => `press:${key}`;

const displayText = (text: string, ascii: boolean): string => {
  const safe = text.replace(/[^ -~]/gu, (char) => isTableGlyph(char) ? char : "?");
  return ascii ? asciiOf(safe) : safe;
};

const childrenText = (children: unknown, ascii: boolean): unknown => {
  if (typeof children === "string") return displayText(children, ascii);
  if (Array.isArray(children)) return children.map((child) => childrenText(child, ascii));
  return children;
};

/**
 * The Button between a one-cell bracket pair in the control colour, inside a keyed frame the
 * pointer hovers, the Button `plain` and inverse under hover. The brackets are Text, so a
 * surface that ignores `plain` and `hover` still shows them. A dimmed Button dims its brackets.
 */
function pressable(ui: Ui, ascii: boolean, props: Props): unknown {
  const label = typeof props.label === "string" ? displayText(props.label, ascii) : props.label;
  const key = String(props.key ?? `label:${String(label)}`);
  const { dimColor, ...rest } = props;
  const dim = dimColor === true ? { dimColor: true } : {};
  const bracket = (text: string) => ui.Text({ color: CONTROL_COLOR, ...dim, children: text });
  return ui.Box({
    key: pressKey(key),
    flexDirection: "row",
    flexShrink: 0,
    children: [
      bracket(PRESS_OPEN),
      ui.Button({ ...rest, ...dim, key, label, plain: true, hover: { ...PRESS_HOVER } }),
      bracket(PRESS_CLOSE),
    ],
  });
}

/** `ui` with every Button drawn through the affordance and every Text in the glyph form named. */
export function styledUi(ui: Ui, ascii: boolean): Ui {
  return {
    Box: ui.Box,
    Text: (props: Props) =>
      ui.Text(
        props.children === undefined
          ? props
          : { ...props, children: childrenText(props.children, ascii) },
      ),
    Button: (props: Props) => pressable(ui, ascii, props),
  };
}

/** How many cells `text` takes: every glyph of the table is one cell, as is every other code point. */
export const cellsOf = (text: string): number => [...text].length;

/** `text` cut to `cells`, ending in `more` when it was cut. */
export function cut(text: string, cells: number, more: string): string {
  const chars = [...text];
  if (chars.length <= cells) return text;
  if (cells <= 0) return "";
  return chars.slice(0, cells - 1).join("") + more;
}
