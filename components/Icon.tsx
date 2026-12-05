"use client";
import { memo } from "react";

/** The twenty symbols the design engineer supplied, on a 24px grid. The names are the sprite's ids, so a
 *  typo is a type error rather than an invisible icon. */
export type IconName =
  | "notes"
  | "search"
  | "graph"
  | "ai"
  | "settings"
  | "back"
  | "more"
  | "attach"
  | "link"
  | "plus"
  | "folder"
  | "check"
  | "close"
  | "chevron-up"
  | "chevron-down"
  | "checkbox"
  | "quote"
  | "code"
  | "list"
  | "trash";

/** The sprite lives in public/, which is copied verbatim and served under the basePath, so the URL has to
 *  carry it. One file, one fetch, and `<use>` resolves the symbol by id. */
const sprite = `${process.env.NEXT_PUBLIC_BASE_PATH || ""}/icons.svg`;

/**
 * One icon. Colour is never a prop: the symbol strokes `currentColor`, so an icon inherits the token from
 * the control it sits in and cannot drift from the token layer. `aria-hidden` because an icon is never
 * the only name of a control here: every icon button carries an aria-label and every tab carries a word.
 */
export const Icon = memo(function Icon({ name, size = 24, className = "" }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <use href={`${sprite}#${name}`} />
    </svg>
  );
});
