"use client";
/** The vault import, from the button that opens it to the sheet that says what came in.
 *
 *  Three screens and no more: choose a file, watch it run, read the result. The result is the point. An
 *  import that says "1,043 notes" and nothing else leaves the person to find out on their own what is
 *  missing, so every number here is something the import decided, including the ones that are not good news:
 *  notes renamed to avoid a clash, canvas files this app cannot read, links to notes the vault did not bring,
 *  and pictures whose file was too large to store.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { sizeLabel, type ImportProgress, type VaultResult } from "@/lib/vault-import";
import BackButton from "./BackButton";

export type VaultImportProps = {
  onClose: () => void;
  /** Reads a .zip and imports it. Rejects with a sentence a person can act on. */
  onZip: (file: File, signal: AbortSignal, onProgress: (p: ImportProgress) => void) => Promise<VaultResult>;
  /** Reads a folder picked on a computer. */
  onFolder: (files: { path: string; file: File }[], signal: AbortSignal, onProgress: (p: ImportProgress) => void) => Promise<VaultResult>;
  /** Takes the import back out: the notes in one undo step, and the files it stored. */
  onUndo: () => void;
  /** Whether the folder picker can work in this browser. A phone's file picker cannot choose a directory. */
  folderPicker: boolean;
};

type Phase =
  | { kind: "idle"; note?: string }
  | { kind: "running"; progress: ImportProgress }
  | { kind: "done"; result: VaultResult }
  | { kind: "error"; message: string };

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export default function VaultImport({ onClose, onZip, onFolder, onUndo, folderPicker }: VaultImportProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const zipRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  const ctl = useRef<AbortController | null>(null);

  // A running import is cancelled when the sheet goes away, so a person who leaves it is not leaving a job
  // writing to their notebook in the background with no way to see it.
  useEffect(() => () => ctl.current?.abort(), []);

  const run = async (start: (signal: AbortSignal, onProgress: (p: ImportProgress) => void) => Promise<VaultResult>) => {
    const signal = new AbortController();
    ctl.current = signal;
    setPhase({ kind: "running", progress: { phase: "files", done: 0, total: 0 } });
    try {
      const result = await start(signal.signal, (progress) => setPhase({ kind: "running", progress }));
      // A stop is not an error, and it is not silence either: what was written, and what was not.
      setPhase(result.cancelled ? { kind: "idle", note: "Stopped. Nothing was imported, and nothing on this device was changed." } : { kind: "done", result });
    } catch (err) {
      setPhase({ kind: "error", message: err instanceof Error ? err.message : "The import stopped before it finished." });
    } finally {
      ctl.current = null;
    }
  };

  const pickZip = (file: File) => void run((signal, onProgress) => onZip(file, signal, onProgress));
  const pickFolder = (files: FileList) => {
    const list = [...files].map((file) => ({ path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name, file }));
    void run((signal, onProgress) => onFolder(list, signal, onProgress));
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg" role="dialog" aria-label="Import an Obsidian vault">
      <div className="safe-t flex items-center gap-2 px-3 pb-2 pt-[max(1rem,var(--safe-top))]">
        <BackButton onClick={onClose} />
        <h2 className="text-lg font-bold">Import an Obsidian vault</h2>
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-4 pb-6" data-testid="vault-sheet" data-phase={phase.kind}>
        {phase.kind === "idle" && (
          <div className="space-y-3 text-sm">
            {phase.note ? <p className="rounded-lg bg-panel px-3 py-2 text-dim" data-testid="vault-stopped">{phase.note}</p> : null}
            <p className="text-dim">
              Your notes, folders and attached pictures come in as they are. The pictures use whatever room this
              device has to spare, and anything that does not fit is named when the import finishes. Nothing already in this notebook is
              changed: a note whose name is taken gets a number after it, and you are told how many.
            </p>
            <button onClick={() => zipRef.current?.click()} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line" data-testid="vault-choose-zip">
              Choose a vault .zip
              <span className="mt-0.5 block text-xs text-dim">On Android: Files → long-press the vault folder → Compress, then pick the .zip here.</span>
            </button>
            {folderPicker && (
              <button onClick={() => dirRef.current?.click()} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line" data-testid="vault-choose-folder">
                Choose the vault folder
                <span className="mt-0.5 block text-xs text-dim">On a computer, this keeps the folder structure without compressing.</span>
              </button>
            )}
            <p className="text-xs text-dim">
              Canvas files are counted and skipped, because this app has no canvas reader. Plugin folders (.obsidian, .trash)
              are skipped too. Nothing is sent anywhere: the import happens on this device.
            </p>
            <input ref={zipRef} type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) pickZip(f); }} />
            <input ref={dirRef} type="file" hidden {...({ webkitdirectory: "true", directory: "true" } as Record<string, string>)} onChange={(e) => { const f = e.target.files; if (f && f.length) pickFolder(f); e.target.value = ""; }} />
          </div>
        )}

        {phase.kind === "running" && (
          <div className="space-y-3 text-sm" data-testid="vault-progress">
            <div className="rounded-xl bg-panel p-4">
              <div className="flex items-baseline justify-between">
                <span className="font-medium">
                  {phase.progress.phase === "files" ? "Reading files" : phase.progress.phase === "notes" ? "Reading notes" : "Saving"}
                </span>
                <span className="text-xs text-dim">
                  {phase.progress.total > 0 ? `${phase.progress.done.toLocaleString()} of ${phase.progress.total.toLocaleString()}` : "starting"}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
                <div
                  className="h-full bg-accent transition-[width] duration-150"
                  style={{ width: `${phase.progress.total ? Math.min(100, Math.round((phase.progress.done / phase.progress.total) * 100)) : 4}%` }}
                />
              </div>
              <div className="mt-2 truncate text-xs text-dim" dir="auto">{phase.progress.current ?? "…"}</div>
            </div>
            <button onClick={() => ctl.current?.abort()} className="w-full rounded-lg bg-panel px-4 py-3 active:bg-line">Stop</button>
          </div>
        )}

        {phase.kind === "error" && (
          <div className="space-y-3 text-sm" data-testid="vault-error">
            <p className="rounded-lg bg-red-950 p-3 text-red-300">{phase.message}</p>
            <button onClick={() => setPhase({ kind: "idle" })} className="w-full rounded-lg bg-panel px-4 py-3 active:bg-line">Try again</button>
          </div>
        )}

        {phase.kind === "done" && <ResultSheet result={phase.result} onUndo={() => { onUndo(); setPhase({ kind: "idle" }); }} onDone={onClose} />}
      </div>
    </div>
  );
}

function Row({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  return (
    <div className="border-b border-line/60 py-2 last:border-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-dim">{label}</span>
        <span className="shrink-0 font-medium" dir="auto">{value}</span>
      </div>
      {note ? <div className="mt-0.5 text-xs leading-snug text-dim">{note}</div> : null}
    </div>
  );
}

/** A list of names as separate runs, each with its own direction: a mixed Arabic and Latin list in one
 *  right-aligned line reads backwards, and these are the person's own note names. */
function Names({ list }: { list: string[] }) {
  const shown = list.slice(0, 4);
  return (
    <>
      {shown.map((n, i) => (
        <span key={`${n}-${i}`}>
          {i > 0 ? ", " : null}
          <bdi>{n}</bdi>
        </span>
      ))}
      {list.length > shown.length ? ` and ${list.length - shown.length} more` : ""}
    </>
  );
}

function ResultSheet({ result, onUndo, onDone }: { result: VaultResult; onUndo: () => void; onDone: () => void }) {
  const renamed = (list: { from: string; to: string }[]) => <Names list={list.slice(0, 3).map((r) => `${r.from} → ${r.to}`)} />;
  return (
    <div className="space-y-3 text-sm" data-testid="vault-result">
      <p className="font-medium">
        {result.notes > 0 ? `${plural(result.notes, "note", "notes")} imported.` : "Nothing was imported."}
      </p>
      <div className="rounded-xl bg-panel px-3">
        <Row label="Notes" value={result.notes.toLocaleString()} />
        <Row label="Folders" value={result.folders.toLocaleString()} />
        <Row label="Files (pictures and attachments)" value={result.files.toLocaleString()} />
        {/* The room, and where the number came from: a person who finds a picture missing should be able to
            see that the device was the reason, not a limit this app invented. */}
        {result.budget.source === "quota" ? (
          <Row
            label="Space on this device"
            value={`${sizeLabel(result.budget.availableBytes ?? 0)} free`}
            note={`The files could use ${sizeLabel(result.budget.budgetBytes)}, keeping ${sizeLabel(result.budget.headroomBytes)} free for your notes and the browser.`}
          />
        ) : (
          <Row
            label="Space on this device"
            value={`${sizeLabel(result.budget.budgetBytes)} limit`}
            note="This browser did not report how much room is free, so the import used a fixed limit for the files."
          />
        )}
        {result.attachedRefs > 0 && <Row label="References pointed at those files" value={result.attachedRefs.toLocaleString()} />}
        {result.renamed.length > 0 && <Row label="Notes renamed to avoid a clash" value={result.renamed.length.toLocaleString()} note={renamed(result.renamed)} />}
        <Row label="Canvas files skipped" value={result.canvas.toLocaleString()} />
        {result.hidden > 0 && <Row label="Files in hidden or plugin folders skipped" value={result.hidden.toLocaleString()} />}
        {result.missing.length > 0 && <Row label="References to files the vault did not bring" value={result.missing.length.toLocaleString()} note={<Names list={result.missing} />} />}
        {result.unresolved.length > 0 && <Row label="Links to notes that are not here" value={result.unresolved.length.toLocaleString()} note={<Names list={result.unresolved} />} />}
        {result.skippedFiles.length > 0 && <Row label="Files not stored" value={result.skippedFiles.length.toLocaleString()} note={<Names list={result.skippedFiles.map((f) => `${f.path} (${f.reason})`)} />} />}
        {result.skippedNotes.length > 0 && <Row label="Notes not imported" value={result.skippedNotes.length.toLocaleString()} note={<Names list={result.skippedNotes.map((f) => `${f.path} (${f.reason})`)} />} />}
        <Row label="Took" value={`${(result.elapsedMs / 1000).toFixed(1)}s`} />
      </div>
      <p className="text-xs text-dim">
        The notes arrived as one step, so Undo takes the whole import back at once, along with the files it stored.
        Anything you edit afterwards is yours and is not undone.
      </p>
      <div className="flex gap-2">
        <button onClick={onDone} className="flex-1 rounded-lg bg-accent px-4 py-3 font-medium text-black">Done</button>
        <button onClick={onUndo} className="rounded-lg bg-panel px-4 py-3 active:bg-line" data-testid="vault-undo">Undo this import</button>
      </div>
    </div>
  );
}
