"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Note } from "@/lib/notes";
import { bookmarkNameFrom, duplicateBookmark, normalizeBookmarkUrl } from "@/lib/bookmark-url";
import { fetchPage, type PageRead } from "@/lib/page-read";

/** What the dialog hands the app when the person presses Add. `page` is the read that is still running, so
 *  the app can write the page's name and text into the bookmark when they arrive without a second request;
 *  it resolves to null when the page could not be read. */
export type BookmarkDraft = { url: string; name: string; page: Promise<PageRead | null> };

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
 * other title. Nothing waits for it: pressing Add takes the field as it is at that moment, and the page that
 * arrives later renames the note only if the note still carries the name the app gave it, and writes its
 * text only into a body nobody has written in.
 *
 * The lookup's failures are a quiet line, not an error: the bookmark is a bookmark either way, holding its
 * link, and the note says the page could not be read.
 */
export default function BookmarkDialog({ notes, onClose, onOpenExisting, onAdd }: Props) {
  const [link, setLink] = useState("");
  const [name, setName] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<Note | null>(null);
  const [lookup, setLookup] = useState<{ url: string; promise: Promise<PageRead | null>; state: "looking" | "found" | "none" } | null>(null);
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

  // Ask for the page once the link is a link, on a short debounce so typing does not ask per keystroke.
  useEffect(() => {
    if (parsed.status !== "ok") return;
    const url = parsed.url;
    if (askedFor.current === url) return;
    askedFor.current = url;
    // `live` is cleared when the dialog closes or the link changes under the request. It is not tied to
    // the render, so a keystroke in the name field cannot cancel an answer that is on its way.
    let live = true;
    const timer = setTimeout(() => {
      const promise = fetchPage(url);
      setLookup({ url, promise, state: "looking" });
      void promise.then((page) => {
        if (!live) return;
        setLookup((current) => (current?.url === url ? { ...current, state: page ? "found" : "none" } : current));
        // The field is only filled while it is untouched and empty: a name the person typed is never replaced.
        if (page?.title && !typedName.current) setName((current) => (current.trim() ? current : page.title as string));
      });
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [parsed]);

  const add = () => {
    if (parsed.status === "refused") { setRefusal(parsed.reason); setDuplicate(null); return; }
    const already = duplicateBookmark(parsed.url, notes);
    if (already) { setDuplicate(already); setRefusal(null); return; }
    // The read the dialog already started, or one started now: a person who types a link and presses Add
    // inside the debounce still gets the page, because the note is made first and filled in after.
    const page = lookup?.url === parsed.url ? lookup.promise : fetchPage(parsed.url);
    onAdd({ url: parsed.url, name: name.trim(), page });
  };

  const line = (() => {
    if (lookup?.state === "looking") return "Reading the page…";
    if (lookup?.state === "found") return "The page came back. Its name and its text go into the bookmark.";
    if (lookup?.state === "none") return "The page could not be read, so the bookmark keeps the link alone.";
    return null;
  })();

  return (
    <div className="motion-in fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-[var(--gap-4)] pt-[12vh]" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Add a bookmark" className="motion-pop w-full max-w-md rounded-xl border border-line bg-panel p-[var(--gap-4)] shadow-[var(--shadow-island)]">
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

        {/* Quiet, and never in the way: what happened to the page, and what the link means for privacy. */}
        <p className="mb-1 min-h-[1.25rem] text-xs text-dim" aria-live="polite">{line ?? ""}</p>
        <p className="mb-3 text-xs text-dim">The link is sent to r.jina.ai to read the page. Nothing else is sent.</p>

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
