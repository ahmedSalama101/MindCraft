"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { formatDay } from "@/lib/dates";
import {
  rescueChoose,
  rescueExport,
  rescueRebuildIndex,
  rescueSurvey,
  type RescueArchived,
  type RescueCopy,
  type RescueSurvey,
} from "@/lib/rescue";
import type { Confirm } from "./ConfirmDialog";
import { DAMAGED_LIST, rescueMode, rescueNeeded } from "@/lib/rescue-view";
import { withRescueWrite } from "@/lib/rescue-writes";

/** A file out of the app, the same way an export leaves it: a blob, an anchor, a click. */
function saveText(filename: string, text: string, type: string): void {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What a copy's own numbers say, in the words the file actually holds. A copy whose pictures are partly
 *  missing must not be offered as "your notes and pictures": the file cannot carry what is not here. */
function exportLine(copy: RescueCopy): string {
  if (copy.attachments.referenced === 0) return "The .json file holds this copy's notes and folders.";
  if (copy.attachments.missing === 0) return "The .json file holds this copy's notes and pictures.";
  return `This copy's notes are safe. ${plural(copy.attachments.missing, "picture", "pictures")} referenced by it ${
    copy.attachments.missing === 1 ? "is" : "are"
  } not on this device, so the .json file cannot carry ${copy.attachments.missing === 1 ? "it" : "them"}.`;
}

function LastChanged({ at }: { at: number }): ReactNode {
  if (!Number.isFinite(at) || at <= 0) return <>no notes</>;
  return (
    <>
      {"last changed "}
      <bdi>{formatDay(at)}</bdi>
    </>
  );
}

function Sample({ titles }: { titles: string[] }): ReactNode {
  if (titles.length === 0) return null;
  return (
    <p className="mt-1 truncate text-xs text-dim" dir="auto">
      {titles.join(" · ")}
    </p>
  );
}

/** The download pair. The JSON is the one that carries everything, so it is the button; the Markdown file is
 *  text only and says so on its own label, because a file that promises pictures it does not hold is worse
 *  than no file. */
function DownloadRow({
  id,
  busy,
  onDownload,
}: {
  id: string;
  busy: string | null;
  onDownload: (id: string, format: "json" | "markdown") => void;
}): ReactNode {
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <button
        onClick={() => onDownload(id, "json")}
        disabled={busy !== null}
        className="rounded-md bg-line px-3 py-1.5 text-sm font-medium disabled:opacity-60"
      >
        {busy === `${id}:json` ? "Preparing…" : "Download a copy (.json)"}
      </button>
      <button
        onClick={() => onDownload(id, "markdown")}
        disabled={busy !== null}
        className="rounded-md px-3 py-1.5 text-sm text-dim active:bg-line disabled:opacity-60"
      >
        {busy === `${id}:markdown` ? "Preparing…" : "Text only (.md)"}
      </button>
    </div>
  );
}

function ArchivedRow({
  entry,
  busy,
  onDownload,
}: {
  entry: RescueArchived;
  busy: string | null;
  onDownload: (id: string, format: "json" | "markdown") => void;
}): ReactNode {
  return (
    <li className="rounded-lg bg-panel p-3">
      <p className="text-sm" dir="auto">
        <span className="font-medium">{entry.name}</span> · {plural(entry.notes, "note", "notes")} · saved{" "}
        <bdi>{formatDay(entry.archivedAt)}</bdi>
      </p>
      <Sample titles={entry.sample} />
      <DownloadRow id={entry.id} busy={busy} onDownload={onDownload} />
    </li>
  );
}

function CopyCard({
  copy,
  kindLabel,
  selected,
  busy,
  onSelect,
  onDownload,
}: {
  copy: RescueCopy;
  kindLabel: string;
  selected: boolean;
  busy: string | null;
  onSelect: (id: string) => void;
  onDownload: (id: string, format: "json" | "markdown") => void;
}): ReactNode {
  return (
    <div className={`rounded-lg p-3 ${selected ? "bg-panel ring-2 ring-accent" : "bg-panel"}`}>
      <p className="text-sm font-medium" dir="auto">
        {copy.name}
      </p>
      <p className="text-xs text-dim">
        {kindLabel} · {plural(copy.notes, "note", "notes")} · <LastChanged at={copy.lastModified} />
      </p>
      <Sample titles={copy.sample} />
      <p className="mt-2 text-xs text-dim">{exportLine(copy)}</p>
      <DownloadRow id={copy.id} busy={busy} onDownload={onDownload} />
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="radio" name="rescue-copy" checked={selected} onChange={() => onSelect(copy.id)} className="accent-accent" />
        Open this one
      </label>
    </div>
  );
}

/**
 * The way out of a device that will not open, in Settings, and only while there is something to get out of.
 *
 *  Every button here either reads the device or writes a record that did not exist before. Nothing deletes:
 *  the losing copy of a choice is archived by lib/rescue.ts before the choice lands, and a rebuild archives
 *  the damaged list before it writes a new one. The downloads come before the choice on screen, so a person
 *  can always take a file first.
 */
export default function RescueSection({ failed, onConfirm }: { failed: boolean; onConfirm: Confirm }): ReactNode {
  const [survey, setSurvey] = useState<RescueSurvey | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // The probe runs on the way in and nothing else does: a device with nothing to rescue pays one key
  // listing and renders nothing at all.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!failed && !(await rescueNeeded())) return;
      const result = await rescueSurvey();
      if (cancelled) return;
      if (result.status === "ok") {
        setSurvey(result);
        setFailure(null);
      } else {
        setSurvey(null);
        setFailure(result.error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [failed]);

  const download = useCallback(async (id: string, format: "json" | "markdown") => {
    setBusy(`${id}:${format}`);
    setNotice(null);
    const result = await rescueExport(id, format);
    setBusy(null);
    if (result.status === "exported") {
      saveText(result.filename, result.text, format === "json" ? "application/json" : "text/markdown");
      return;
    }
    setNotice(result.status === "failed" ? result.error : result.reason);
  }, []);

  const open = useCallback(
    async (id: string) => {
      const copy = survey?.copies.find((candidate) => candidate.id === id);
      if (!copy) return;
      const other = survey?.copies.filter((candidate) => candidate.id !== id) ?? [];
      const kept = other.length > 0 ? ` ${other.map((candidate) => `“${candidate.name}”`).join(" and ")} will stay on this device as a saved copy, not deleted.` : "";
      const yes = await onConfirm({
        title: `Open “${copy.name}” from now on?`,
        message: kept.trim() || undefined,
        confirmLabel: "Open this one",
        destructive: true,
      });
      if (!yes) return;
      setBusy(`open:${id}`);
      setNotice(null);
      const result = await withRescueWrite(() => rescueChoose(id));
      setBusy(null);
      if (result.status === "chosen") {
        window.location.reload();
        return;
      }
      setNotice(result.status === "failed" ? result.error : result.reason);
    },
    [survey],
  );

  const rebuild = useCallback(async () => {
    const count = survey?.copies.length ?? 0;
    const yes = await onConfirm({
      title: "Rebuild the list of notebooks?",
      message: `Rebuild the list of notebooks from the ${plural(count, "notebook", "notebooks")} on this device? The damaged list is kept on this device as a copy, and nothing is merged.`,
      confirmLabel: "Rebuild the list",
      destructive: true,
    });
    if (!yes) return;
    setBusy("rebuild");
    setNotice(null);
    const result = await withRescueWrite(() => rescueRebuildIndex());
    setBusy(null);
    if (result.status === "rebuilt") {
      window.location.reload();
      return;
    }
    setNotice(result.status === "failed" ? result.error : result.reason);
  }, [survey]);

  if (failure !== null) {
    return (
      <>
        <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-dim">Rescue</h3>
        <p className="mb-3 rounded-lg bg-panel p-3 text-sm text-warning" dir="auto">
          {failure}
        </p>
      </>
    );
  }
  if (!survey) return null;
  const mode = rescueMode(survey);
  if (mode === "none") return null;

  const chosen = survey.copies.find((copy) => copy.id === selected) ?? null;

  return (
    <>
      <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-dim">Rescue</h3>
      <div className="mb-3 space-y-3">
        {mode === "damaged" && (
          <>
            <p className="rounded-lg bg-panel p-3 text-sm" dir="auto">
              {DAMAGED_LIST}
            </p>
            {survey.index.problems.length > 0 && (
              // What the record said, in its own words, behind a click: the sentence above is what a person
              // acts on, and the raw text is for anyone who wants to check the claim against the device.
              <details className="ps-1 text-xs text-dim">
                <summary className="cursor-pointer select-none">Details</summary>
                <ul className="mt-1 list-disc space-y-0.5 ps-6" dir="auto">
                  {survey.index.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </details>
            )}
            <p className="text-sm">
              {survey.copies.length > 0
                ? `${plural(survey.copies.length, "notebook is", "notebooks are")} still on this device. Take a file from each before anything else:`
                : "No notebook could be read on this device. A rebuild will start an empty list rather than lose anything."}
            </p>
            {survey.copies.map((copy) => (
              <div key={copy.id} className="rounded-lg bg-panel p-3">
                <p className="text-sm font-medium" dir="auto">
                  {copy.name}
                </p>
                <p className="text-xs text-dim">
                  {plural(copy.notes, "note", "notes")} · <LastChanged at={copy.lastModified} />
                </p>
                <Sample titles={copy.sample} />
                <p className="mt-2 text-xs text-dim">{exportLine(copy)}</p>
                <DownloadRow id={copy.id} busy={busy} onDownload={download} />
              </div>
            ))}
            <button
              onClick={() => void rebuild()}
              disabled={busy !== null}
              className="w-full rounded-lg bg-accent px-4 py-3 font-medium text-black disabled:opacity-60"
            >
              {busy === "rebuild" ? "Rebuilding…" : "Rebuild the list"}
            </button>
            <p className="text-xs text-dim">
              Rebuilding gives every notebook on this device its own space and keeps the damaged list as a copy. If two copies still disagree afterwards, this screen offers them to choose between.
            </p>
          </>
        )}

        {mode === "conflict" && (
          <>
            <p className="rounded-lg bg-panel p-3 text-sm" dir="auto">
              This device holds two different copies of your notebook, and they disagree. Both are still here, untouched. Choose the one MindCraft opens from now on.
            </p>
            {survey.copies.map((copy) => (
              <CopyCard
                key={copy.id}
                copy={copy}
                kindLabel={copy.kind === "legacy" ? "from before spaces" : "in a space"}
                selected={selected === copy.id}
                busy={busy}
                onSelect={setSelected}
                onDownload={download}
              />
            ))}
            <button
              onClick={() => chosen && void open(chosen.id)}
              disabled={chosen === null || busy !== null}
              className="w-full rounded-lg bg-accent px-4 py-3 font-medium text-black disabled:opacity-60"
            >
              {busy?.startsWith("open:") ? "Opening…" : chosen ? `Open “${chosen.name}”` : "Choose the copy to open"}
            </button>
            <p className="text-xs text-dim">
              The copy you do not open stays on this device as a saved copy, so nothing is lost by choosing. Take a file first if you want one.
            </p>
          </>
        )}

        {mode === "archive" && (
          <p className="rounded-lg bg-panel p-3 text-sm" dir="auto">
            MindCraft is opening one notebook. The copies a rescue kept are below, saved on this device and never deleted.
          </p>
        )}

        {survey.archived.length > 0 && (
          <>
            <p className="text-xs font-semibold uppercase tracking-wide text-dim">Saved copies</p>
            <ul className="space-y-2">
              {survey.archived.map((entry) => (
                <ArchivedRow key={entry.id} entry={entry} busy={busy} onDownload={download} />
              ))}
            </ul>
          </>
        )}

        {notice && (
          <p className="rounded-lg bg-panel p-3 text-sm text-warning" dir="auto">
            {notice}
          </p>
        )}
      </div>
    </>
  );
}
