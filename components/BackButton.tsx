"use client";
import { BackIcon } from "@/components/icons";

/** The way out of a full screen (Settings, AI). Same label and shape as the editor's Back control, so
 *  there is one Back in the app and the same target size at every width. It is a real button: it is
 *  reachable by Tab and it is the first stop on the screen. */
export default function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label="Back to notes"
      className="flex h-11 w-11 min-w-0 shrink-0 items-center justify-center rounded-full text-dim active:bg-line"
    >
      <BackIcon size={20} />
    </button>
  );
}
