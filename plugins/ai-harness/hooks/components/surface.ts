import { styledUi, type Ui } from "./look.js";

export interface Surface {
  readonly id: "band" | "pane";
  readonly ui: Ui;
  readonly columns: number;
}

/** The band above the prompt: `columns` is the band's bodyColumns. */
export const bandSurface = (ui: Ui, columns: number, ascii: boolean): Surface => ({
  id: "band",
  ui: styledUi(ui, ascii),
  columns,
});

/** The pane: `columns` its bodyColumns. */
export const paneSurface = (ui: Ui, columns: number, ascii: boolean): Surface => ({
  id: "pane",
  ui: styledUi(ui, ascii),
  columns,
});
