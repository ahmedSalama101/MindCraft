"use client";

import { useId } from "react";

/** The icon set.
 *
 *  One hand, one grid, one stroke. A 24-unit grid, a 1.6 stroke, round caps and round joins, no sharp
 *  terminals anywhere, and an optical size that is set where it is used rather than inherited from a font
 *  size: 20 in a control, 18 on the island, 16 inline in text. The AI mark is the only filled shape in the
 *  set, which is what keeps it distinctive - if every icon were a sparkle the AI control would stop
 *  meaning anything.
 */
type IconProps = { size?: number; className?: string; strokeWidth?: number };

function Glyph({ size = 20, className, strokeWidth = 1.6, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

export const NoteIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M5.5 4.5h8L18.5 9.5v10h-13z" />
    <path d="M13.5 4.5v5h5" />
    <path d="M8.5 13h7M8.5 16.5h4.5" />
  </Glyph>
);

export const BookmarksIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M7 4.5h10a1 1 0 0 1 1 1v14l-6-4-6 4v-14a1 1 0 0 1 1-1z" />
  </Glyph>
);

/** A five point star, drawn on the same grid as the rest. `filled` is the state, not a second glyph: the
 *  outline is a note that is not a favourite, the filled one is the mark itself. */
export const StarIcon = ({ filled = false, ...p }: IconProps & { filled?: boolean }) => (
  <Glyph {...p}>
    <path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" fill={filled ? "currentColor" : "none"} />
  </Glyph>
);

export const GraphIcon = (p: IconProps) => (
  <Glyph {...p}>
    <circle cx="6" cy="17" r="2.4" />
    <circle cx="17" cy="7" r="2.4" />
    <circle cx="17" cy="17" r="2.4" />
    <path d="M8.2 15.6 14.8 8.6M8.4 17h6.2" />
  </Glyph>
);

export const MoreIcon = (p: IconProps) => (
  <Glyph {...p}>
    <circle cx="6" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="18" cy="12" r="1.2" fill="currentColor" stroke="none" />
  </Glyph>
);

export const SearchIcon = (p: IconProps) => (
  <Glyph {...p}>
    <circle cx="11" cy="11" r="6.2" />
    <path d="M15.6 15.6 20 20" />
  </Glyph>
);

export const PlusIcon = (p: IconProps) => (
  <Glyph strokeWidth={2} {...p}>
    <path d="M12 5.5v13M5.5 12h13" />
  </Glyph>
);

export const FolderIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M4 7.5a1 1 0 0 1 1-1h4l1.8 2H19a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
  </Glyph>
);

export const BackIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M14.5 5.5 8 12l6.5 6.5" />
  </Glyph>
);

export const OutlineIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M4.5 7h15M4.5 12h11M4.5 17h7" />
  </Glyph>
);

export const AttachIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M17.5 10.5 11 17a3.5 3.5 0 0 1-5-5l7-7a2.5 2.5 0 0 1 3.5 3.5l-7 7a1.2 1.2 0 0 1-1.7-1.7l6-6" />
  </Glyph>
);

export const LinkIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M10.5 13.5a3.5 3.5 0 0 0 5 0l2.5-2.5a3.5 3.5 0 0 0-5-5l-1 1" />
    <path d="M13.5 10.5a3.5 3.5 0 0 0-5 0L6 13a3.5 3.5 0 0 0 5 5l1-1" />
  </Glyph>
);

export const TrashIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M5 7.5h14M9.5 7.5V5h5v2.5M7 7.5 8 20h8l1-12.5" />
  </Glyph>
);

export const ExternalIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M13.5 5.5H19v5.5M19 5.5l-7.5 7.5" />
    <path d="M18 14.5v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1h4" />
  </Glyph>
);

/** The AI mark: one gradient field declared in the icon's own coordinate space, three stars filled with
 *  that same gradient. A star shows whatever part of the field it sits over, so its colour changes because
 *  the shape moves through the field, not because anything animates colour. Reduced motion freezes the
 *  rest frame. */
const STAR = "M12 1.6C12.7 8.2 15.8 11.3 22.4 12C15.8 12.7 12.7 15.8 12 22.4C11.3 15.8 8.2 12.7 1.6 12C8.2 11.3 11.3 8.2 12 1.6Z";

export function AIMark({ size = 28, className, animate = true }: { size?: number; className?: string; animate?: boolean }) {
  const id = useId().replace(/[:]/g, "");
  // THE OPTICAL STEP. Below 25px a satellite rasterises into five lit pixels with no readable shape, so the
  // mark loses its satellites rather than drawing them badly: one star, centred on the field. At 26px and
  // above the three stars have room and the mark is the constellation. Same path, same gradient at both
  // sizes, so the small mark is the large one with less of it. The boundary is read from the rendered size
  // rather than passed in, because a caller that forgets the prop is a header full of debris.
  const single = size <= 24;
  const stars: [number, number, number][] = single
    ? [[15.6, 12, 12]]
    : [
        [12.2, 12, 12],
        [7.3, 17.6, 6.4],
        [7.3, 6.4, 17.6],
      ];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id={`ai-${id}`} gradientUnits="userSpaceOnUse" x1="1" y1="23" x2="23" y2="1">
          <stop offset="0" stopColor="var(--ai-field-1)" />
          <stop offset="0.5" stopColor="var(--ai-field-2)" />
          <stop offset="1" stopColor="var(--ai-field-3)" />
        </linearGradient>
      </defs>
      {stars.map(([s, cx, cy], i) => {
        const k = s / 24;
        return (
          <g key={i} className={animate ? `ai-star ai-star-${i}` : undefined}>
            <path
              d={STAR}
              fill={`url(#ai-${id})`}
              transform={`translate(${(cx - 12 * k).toFixed(2)} ${(cy - 12 * k).toFixed(2)}) scale(${k.toFixed(3)})`}
            />
          </g>
        );
      })}
    </svg>
  );
}
