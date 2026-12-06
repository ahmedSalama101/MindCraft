"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Note } from "@/lib/notes";
import { bookmarkNameFrom, duplicateBookmark, normalizeBookmarkUrl } from "@/lib/bookmark-url";
import { fetchPageTitle } from "@/lib/page-title";

/** What the dialog hands the app when the person presses Add. `title` is the lookup that is still running, so
 *  the app can adopt the page's name later without a second request; it resolves to null when there is none. */
export type BookmarkDraft = { url: string; name: string; title: Promise<string | null> };

type Props = {
  /** The live notebook, for the duplicate check: a link already in the list is opened, not added twice. */
  notes: Note[];
  onClose: () => void;
  onOpenExisting: (id: string) => void;
  onAdd: (draft: BookmarkDraft) => void;
};

/**
 * Add a bookmark: a link, and a name if the person wants one.
 *
 * The name is never required. It starts empty with the address-derived name as its placeholder, and the page
 * title - if the reader service answers in time - is put into the field, where it can be edited like any
 * other title. Nothing waits for it: pressing Add takes the field as it is at that moment, and a title that
 * arrives later renames the note only if the note still carries the name the app gave it.
 *
 * The lookup's failures are a quiet line, not an error: the bookmark is a bookmark either way.
 */
export default function BookmarkDialog({ notes, onClose, onOpenExisting, onAdd }: Props) {
  const [link, setLink] = useState("");
  const [name, setName] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<Note | null>(null);
  const [lookup, setLookup] = useState<{ url: string; promise: Promise<string | null>; state: "looking" | "found" | "none" } | null>(null);
  const typedName = useRef(false);
  const linkField = useRef<HTMLInputElement>(null);
  /** The link a lookup has already been started for, so a re-render does not ask twice and a name being
   *  typed does not cancel a lookup that is still in the air. */
  const askedFor = useRef<string | null>(null);

  useEffect(() => { linkField.current?.focus(); }, []);

  // Only the link decides what the link is: the name field is not part of the parse, so typing a name
  // cannot change `parsed` and cannot tear down a lookup that is running.
  const parsed = useMemo(() => normalizeBookmarkUrl(link), [link]);
  const derived = useMemo(() => (parsed.status === "ok" ? bookmarkNameFrom(parsed.url) : ""), [parsed]);

  // Ask for the page's title once the link is a link, on a short debounce so typing does not ask per keystroke.
  useEffect(() => {
    if (parsed.status !== "ok") return;
    const url = parsed.url;
    if (askedFor.current === url) return;
    askedFor.current = url;
    // `live` is cleared when the dialog closes or the link changes under the request. It is not tied to
    // the render, so a keystroke in the name field cannot cancel an answer that is on its way.
    let live = true;
    const timer = setTimeout(() => {
      const promise = fetchPageTitle(url);
      setLookup({ url, promise, state: "looking" });
      void promise.then((title) => {
        if (!live) return;
        setLookup((current) => (current?.url === url ? { ...current, state: title ? "found" : "none" } : current));
        // The field is only filled while it is untouched and empty: a name the person typed is never replaced.
        if (title && !typedName.current) setName((current) => (current.trim() ? current : title));
      });
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [parsed]);

  const add = () => {
    if (parsed.status === "refused") { setRefusal(parsed.reason); setDuplicate(null); return; }
    const already = duplicateBookmark(parsed.url, notes);
    if (already) { setDuplicate(already); setRefusal(null); return; }
    const title = lookup?.url === parsed.url ? lookup.promise : Promise.resolve<string | null>(null);
    onAdd({ url: parsed.url, name: name.trim(), title });
  };

  const line = (() => {
    if (lookup?.state === "looking") return "Reading the page title…";
    if (lookup?.state === "found") return "The name came from the page. Change it if you like.";
    if (lookup?.state === "none") return "No title came back, so the name is yours to type.";
    return null;
  })();

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-[var(--gap-4)] pt-[12vh]" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Add a bookmark" className="w-full max-w-md rounded-xl border border-line bg-panel p-[var(--gap-4)] shadow-[var(--shadow-island)]">
        <h2 className="mb-3 text-lg font-semibold">Add a bookmark</h2>

        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-dim" htmlFor="bookmark-link">Link</label>
        <input
          id="bookmark-link"
          ref={linkField}
          value={link}
          onChange={(e) => { setLink(e.target.value); setRefusal(null); setDuplicate(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") add(); }}
          placeholder="https://example.com/page"
          dir="ltr"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          className="mb-3 h-[var(--ctl-2)] w-full rounded-lg border border-line bg-[rgb(var(--sunken))] px-[var(--gap-3)] text-sm outline-none"
        />

        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-dim" htmlFor="bookmark-name">Name <span className="font-normal normal-case tracking-normal">(optional)</span></label>
        <input
          id="bookmark-name"
          value={name}
          onChange={(e) => { typedName.current = true; setName(e.target.value); }}
          onKeyDown={(e) => { if (e.key === "Enter") add(); }}
          placeholder={derived || "example.com"}
          dir="auto"
          className="mb-2 h-[var(--ctl-2)] w-full rounded-lg border border-line bg-[var(--sunken)] px-[var(--gap-3)] text-sm outline-none"
        />

        {/* Quiet, and never in the way: what happened to the page title, and what the link means for privacy. */}
        <p className="mb-1 min-h-[1.25rem] text-xs text-dim" aria-live="polite">{line ?? ""}</p>
        <p className="mb-3 text-xs text-dim">The link is sent to r.jina.ai to read the page&apos;s title. Nothing else is sent.</p>

        {refusal && <p className="mb-3 rounded-lg bg-[rgb(var(--sunken))] p-3 text-sm text-warning" role="alert">{refusal}</p>}
        {duplicate && (
          <p className="mb-3 rounded-lg bg-[rgb(var(--sunken))] p-3 text-sm" role="status">
            That link is already in your bookmarks: “{duplicate.title}”.{" "}
            <button onClick={() => onOpenExisting(duplicate.id)} className="font-medium text-accent">Open it</button>
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm active:bg-line">Cancel</button>
          <button onClick={add} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-[rgb(var(--on-accent))]">Add bookmark</button>
        </div>
      </div>
    </div>
  );
}
