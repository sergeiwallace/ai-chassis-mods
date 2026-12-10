export interface Glyph {
  readonly glyph: string;
  readonly ascii: string;
  readonly meaning: string;
}

const entry = (glyph: string, ascii: string, meaning: string): Glyph => ({ glyph, ascii, meaning });

export const GLYPHS = {
  "pane.toggle": entry("◨", "+", "open or close the ai-harness pane"),
  "size.minimize": entry("⊟", "_", "minimize the band and the pane to one chip"),
  "size.maximize": entry("⊞", "^", "restore the band and the pane from their chip"),
  "control.expand": entry("▿", "v", "show inbox rows"),
  "control.collapse": entry("▵", "^", "hide inbox rows"),
  "kind.injection": entry("⇢", ">", "an automatic prompt injection armed for the session"),
  "kind.reload": entry("⟳", "@", "a plugin reload the session should make"),
  "kind.check-in": entry("◷", "o", "a goal check-in the waker will send"),
  "kind.other": entry("◦", "-", "an indicator of a kind this build does not know"),
  "message.direct": entry("⊡", "m", "an unread message addressed to this session"),
  "message.broadcast": entry("⁂", "*", "an unread broadcast this session received"),
  "state.blocked": entry("⊘", "!", "held back by what the next word names"),
  "state.done": entry("✓", "v", "done and verified"),
  "state.failed": entry("⊗", "x", "gave up or refused"),
  "text.more": entry("⋯", ".", "text cut short"),
  "text.separator": entry("⋅", "|", "between two parts of a line"),
  "text.stale": entry("◌", "?", "the host contract was not refreshed in time"),
  "control.refresh": entry("↻", "r", "read the host's state again now"),
} as const satisfies Record<string, Glyph>;

export type GlyphId = keyof typeof GLYPHS;

const ASCII_OF: ReadonlyMap<string, string> = new Map(
  Object.values(GLYPHS).map((one: Glyph) => [one.glyph, one.ascii]),
);

/** True when `char` is one of the table's glyphs. */
export const isTableGlyph = (char: string): boolean => ASCII_OF.has(char);

/** `text` with every table glyph replaced by its ASCII form. */
export function asciiOf(text: string): string {
  let out = "";
  for (const char of text) out += ASCII_OF.get(char) ?? char;
  return out;
}

/** `id`'s glyph. Drawn through the look, which swaps it for its ASCII form under the option. */
export const glyphOf = (id: GlyphId): string => GLYPHS[id].glyph;
