/** How close the contour lines lie: each step moves the finer lines one zoom level. */
export type ContourSpacing = "wide" | "normal" | "close";
export const CONTOUR_SPACINGS: Record<ContourSpacing, string> = { wide: "Wider", normal: "Normal", close: "Closer" };

/**
 * Every how many metres there is a line, and the tile level it starts at. Each spacing divides the
 * one before it, so a level only adds lines (which can fade in) and never takes any away.
 */
const STEPS = [[200, 0], [100, 11], [50, 12], [10, 14]] as const;
const SHIFT: Record<ContourSpacing, number> = { wide: 1, normal: 0, close: -1 };

export const contourSteps = (spacing: ContourSpacing = "normal") =>
  STEPS.map(([metres, level]) => ({ metres, level: level && level + SHIFT[spacing] }));

/** Metres between the lines of a tile of this level. */
export const contourMetres = (level: number, spacing: ContourSpacing = "normal") =>
  contourSteps(spacing).filter((step) => step.level <= level).at(-1)!.metres;

/** The map asks for contour tiles under this scheme; `services/contours.ts` answers. */
export const CONTOUR_SCHEME = "contours";
export const contourTiles = (spacing: ContourSpacing = "normal") => `${CONTOUR_SCHEME}://${spacing}/{z}/{x}/{y}`;
