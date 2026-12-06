"use client";
import { useEffect, useState } from "react";
import {
  REBINDABLE,
  bindingProblem,
  effectiveBindings,
  formatBinding,
  labelFor,
  strokeFromEvent,
  BINDINGS,
} from "@/lib/commands/keymap";

/** The keyboard shortcuts a person may change: one row per command that has a handler, the key it has now,
 *  a Change button that listens for the next chord, and Reset when it is not the default. The rules about
 *  what is allowed live in lib/commands/keymap.ts; this component only asks them and shows the answer. */
export default function HotkeySettings({
  hotkeys,
  dropped = {},
  onChange,
}: {
  hotkeys: Record<string, string>;
  /** Commands whose saved shortcut was read and then not used, with the reason. Each gets a Reset, because
   *  the value is still in the record until a write replaces it. */
  dropped?: Record<string, string>;
  /** `binding` is the stored form ("Mod+J"), or null to go back to the default. */
  onChange: (command: string, binding: string | null) => void;
}) {
  const [listening, setListening] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ command: string; message: string } | null>(null);
  const table = effectiveBindings(hotkeys);

  useEffect(() => {
    if (!listening) return;
    const command = listening;
    // Capture phase on window, so the chord being recorded never reaches the app's own shortcuts: pressing
    // the key you want to bind must not also run what it does today.
    const h = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setListening(null); setProblem(null); return; }
      const stroke = strokeFromEvent(e);
      if (!stroke) return; // only a modifier so far: keep waiting for the key
      e.preventDefault();
      e.stopPropagation();
      const why = bindingProblem(command, stroke, table);
      if (why) { setProblem({ command, message: why }); return; }
      setListening(null);
      setProblem(null);
      onChange(command, formatBinding(stroke));
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [listening, table, onChange]);

  return (
    <div className="mb-3 rounded-lg bg-panel p-3">
      <ul className="space-y-1" aria-label="Keyboard shortcuts">
        {REBINDABLE.map(({ command, title }) => {
          const changed = hotkeys[command] !== undefined && labelFor(command, table) !== labelFor(command, BINDINGS);
          const active = listening === command;
          const wasDropped = dropped[command] !== undefined;
          return (
            <li key={command} className="flex flex-wrap items-center gap-2 py-1">
              {/* A phone squeezes a flex-1 title to a sliver beside a long chord: "Command palette" became a
                  6px column the key chip sat on top of (measured at 390px). The title takes the whole first line
                  and the chord and buttons wrap under it, so the row reads as two lines instead of a broken one.
                  From the sm breakpoint there is room for the one-line row it always had. */}
              <span className="min-w-0 basis-full text-sm sm:basis-auto sm:flex-1">{title}</span>
              <kbd className="rounded bg-line px-2 py-1 font-mono text-xs" data-command={command}>
                {active ? "Press the new shortcut" : (labelFor(command, table) ?? "none")}
              </kbd>
              <button
                type="button"
                aria-label={`${active ? "Cancel changing" : "Change"} shortcut for ${title}`}
                onClick={() => { setProblem(null); setListening(active ? null : command); }}
                className="min-h-11 rounded-md bg-line px-3 text-sm active:opacity-80"
              >
                {active ? "Cancel" : "Change"}
              </button>
              {(changed || wasDropped) && !active && (
                <button
                  type="button"
                  aria-label={`Reset shortcut for ${title} to ${labelFor(command, BINDINGS)}`}
                  onClick={() => { setProblem(null); onChange(command, null); }}
                  className="min-h-11 rounded-md bg-line px-3 text-sm active:opacity-80"
                >
                  Reset
                </button>
              )}
              {wasDropped && !active && problem?.command !== command && (
                <p role="alert" className="basis-full text-xs text-warning">The saved shortcut was not used: {dropped[command]}</p>
              )}
              {problem?.command === command && (
                <p role="alert" className="basis-full text-xs text-warning">{problem.message}</p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-dim">
        Esc closes panels and cannot be changed. Undo and redo act outside text fields; inside one, the browser keeps its own
        Ctrl/Cmd Z. Shortcuts are saved on this device and travel in a backup.
      </p>
    </div>
  );
}

