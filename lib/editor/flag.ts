"use client";
/** Which editing surface a note opens on.
 *
 *  The hand-built block editor is still what a normal visitor gets; CodeMirror is behind this flag until the
 *  new surface is proven. Two ways in, both cheap to undo:
 *
 *    ?editor=codemirror   on any address - the note opens in CodeMirror, and the choice is remembered on
 *                         this device, so the next visit needs no link
 *    ?editor=blocks       back to the old editor, also remembered
 *
 *  The URL wins over what was stored, so a link can switch a device either way. The page is exported as
 *  static HTML, so the server has no flag to read and the first paint is the old editor; the linked surface
 *  arrives once the page is live.
 */
import { useEffect, useSyncExternalStore } from "react";

export type EditorSurface = "blocks" | "codemirror";
export const SURFACE_KEY = "mindcraft:editor";
export const SURFACE_PARAM = "editor";
/** The old editor, until the new one is proven. */
export const DEFAULT_SURFACE: EditorSurface = "blocks";

/** A stored or linked value, or null when it names no surface this build has. */
export function asSurface(value: string | null | undefined): EditorSurface | null {
  return value === "blocks" || value === "codemirror" ? value : null;
}

/** The URL first, then what this device remembered, then the default. Pure, so the order is testable. */
export function resolveSurface(param: string | null | undefined, stored: string | null | undefined): EditorSurface {
  return asSurface(param) ?? asSurface(stored) ?? DEFAULT_SURFACE;
}

/** The address's own answer, or what this device remembered. Read from the live page rather than stored in
 *  state: the URL and localStorage are the state, and a copy in React could only drift from them. */
function linkedSurface(): EditorSurface {
  let stored: string | null = null;
  let param: string | null = null;
  try {
    stored = window.localStorage.getItem(SURFACE_KEY);
    param = new URL(window.location.href).searchParams.get(SURFACE_PARAM);
  } catch {
    // A device that refuses storage, or an address that will not parse, still gets the default.
  }
  return resolveSurface(param, stored);
}

/** The page is exported as static HTML, so the server cannot know the flag and the first paint is the old
 *  editor. The real answer arrives once the page is live, which is what a subscription to the URL gives us. */
const serverSurface = () => DEFAULT_SURFACE;
/** There is no event to listen for: the address and this device's memory are read on every snapshot. */
const subscribe = () => () => {};

/** Remember a surface named in the address straight away, before anything can reload the page.
 *
 *  The flag is normally remembered when a note opens (useEditorSurface), which is too late for a page that
 *  reloads itself first: the preview reloads once into `?v=<build>`, and if that reload ever loses the query
 *  string the device is left on the default editor with nothing written down to say otherwise. Called at
 *  boot, this makes the link survive the reload even when the address does not.
 */
export function rememberLinkedSurface(): void {
  try {
    const param = new URL(window.location.href).searchParams.get(SURFACE_PARAM);
    const surface = asSurface(param);
    if (!surface) return;
    window.localStorage.setItem(SURFACE_KEY, surface);
  } catch {
    // No storage, or an address that will not parse: the link still works for this load.
  }
}

/** The surface this note should use. */
export function useEditorSurface(): EditorSurface {
  const surface = useSyncExternalStore(subscribe, linkedSurface, serverSurface);
  useEffect(() => {
    // A link that named a surface is remembered on this device, so the next visit needs no link. The URL
    // still wins over what is stored, so a link can switch a device either way.
    let param: string | null = null;
    try {
      param = new URL(window.location.href).searchParams.get(SURFACE_PARAM);
    } catch {
      param = null;
    }
    if (!asSurface(param)) return;
    try {
      window.localStorage.setItem(SURFACE_KEY, surface);
    } catch {
      // Nothing to remember; the link still works for this load.
    }
  }, [surface]);
  return surface;
}
