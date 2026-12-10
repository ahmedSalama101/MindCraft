"use client";
/** The app's own confirmation, in place of window.confirm.
 *
 *  A native dialog is not a dialog in every client: an embedded webview, a kiosk browser or anything that
 *  suppresses script dialogs answers nothing, and window.confirm then returns false, so the action the person
 *  asked for silently does nothing. This is the same question drawn in the app, with the same two answers,
 *  and it works wherever the app itself does.
 *
 *  One request at a time: `ask` returns a promise, and the caller awaits the answer. A second question asked
 *  while one is open replaces it, which is what a two-step confirmation (the trash) needs.
 */
import { useEffect, useRef } from "react";


export type ConfirmRequest = {
  /** The question, as the dialog's heading and its accessible name. */
  title: string;
  /** The detail under it: what happens, what cannot be undone, what is kept. */
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Draws the confirming button as the destructive one it is. */
  destructive?: boolean;
  /** For disclosure, give initial focus to the safe choice. */
  focusCancel?: boolean;
};

export type Confirm = (request: ConfirmRequest) => Promise<boolean>;

/** The request being answered, plus the promise's resolve. */
export type PendingConfirm = ConfirmRequest & { resolve: (answer: boolean) => void };

export function ConfirmDialog({ request, onAnswer }: { request: PendingConfirm | null; onAnswer: (answer: boolean) => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!request) return;
    // The confirming button takes focus, so a keyboard user answers with Enter and can still Tab to Cancel.
    (request.focusCancel ? cancelRef : confirmRef).current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onAnswer(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [request, onAnswer]);

  if (!request) return null;

  return (
    <div
      className="motion-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-[var(--gap-4)]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onAnswer(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={request.title}
        className="motion-pop w-full max-w-md rounded-xl border border-line bg-panel p-[var(--gap-4)] shadow-[var(--shadow-island)]"
      >
        <h2 className="text-base font-semibold" dir="auto">{request.title}</h2>
        {request.message && <p className="mt-2 whitespace-pre-line text-sm text-dim" dir="auto">{request.message}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button ref={cancelRef} onClick={() => onAnswer(false)} className="rounded-lg px-4 py-2 text-sm active:bg-line">
            {request.cancelLabel ?? "Cancel"}
          </button>
          <button
            ref={confirmRef}
            onClick={() => onAnswer(true)}
            className={`rounded-lg px-4 py-2 text-sm font-medium ${request.destructive ? "bg-red-500 text-white" : "bg-accent text-[rgb(var(--on-accent))]"}`}
          >
            {request.confirmLabel ?? "Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}
