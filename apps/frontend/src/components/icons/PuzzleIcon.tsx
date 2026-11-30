/**
 * The POM puzzle as an icon: the four pieces of `PuzzleBackdrop` locked
 * together, drawn as strokes only (no colours), from the same edge curves
 * (knob `.34-.66` of the side, `.25` deep): the outline once, and each seam
 * once in a finer line, so the knobs read as joints and not as a pinwheel. Its props follow lucide's, so it
 * stands wherever a menu or dock icon goes. The standalone file is
 * `assets/brand/pieces-icon.svg`.
 */
import { forwardRef, type SVGProps } from "react";
import type { LucideIcon } from "lucide-react";

/** The puzzle's outline: the four pieces locked together make a square. */
export const PUZZLE_OUTLINE = "M2 2H22V22H2Z";
/**
 * The seams between the pieces, each drawn once (the pieces' shared edges,
 * with their knobs and holes), so they stay finer than the outline.
 */
export const PUZZLE_SEAMS = [
  "M12 2L12 5.4C12 6 14.4 4.8 14.5 7C14.4 9.2 12 8 12 8.6L12 12",
  "M12 12L8.6 12C8 12 9.2 9.6 7 9.5C4.8 9.6 6 12 5.4 12L2 12",
  "M12 12L15.4 12C16 12 14.8 14.4 17 14.5C19.2 14.4 18 12 18.6 12L22 12",
  "M12 22L12 18.6C12 18 9.6 19.2 9.5 17C9.6 14.8 12 16 12 15.4L12 12",
];
/** How much finer the seams are than the outline. */
const SEAM_RATIO = 0.55;

type Props = SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number | string; absoluteStrokeWidth?: boolean };

const Puzzle = forwardRef<SVGSVGElement, Props>(({ size = 24, strokeWidth = 1.6, color = "currentColor", absoluteStrokeWidth: _a, ...rest }, ref) => (
  <svg
    ref={ref}
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={strokeWidth}
    strokeLinejoin="round"
    strokeLinecap="round"
    {...rest}
  >
    <path d={PUZZLE_OUTLINE} />
    {PUZZLE_SEAMS.map((d) => (
      <path key={d} d={d} strokeWidth={Number(strokeWidth) * SEAM_RATIO} />
    ))}
  </svg>
));
Puzzle.displayName = "PuzzleIcon";

/** Typed as a lucide icon, so the menu table and the dock take it as one. */
export const PuzzleIcon = Puzzle as unknown as LucideIcon;
