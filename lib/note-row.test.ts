import { describe, expect, it } from "vitest";
import { act, createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { NoteRow } from "@/components/NoteRow";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Row = { id: string; title: string };

/** The list as App renders it: a stable handler, a stable render counter, primitives per row. Written
 *  with createElement because this test lives under lib/ and the test config only picks up .ts. */
function List({ rows, onOpen, onRender }: { rows: Row[]; onOpen: (id: string) => void; onRender: (id: string) => void }) {
  return h(
    Fragment,
    null,
    ...rows.map((r) => h(NoteRow, { key: r.id, id: r.id, title: r.title, selected: false, onOpen, onRender })),
  );
}

describe("the notes list", () => {
  it("re-renders one row when one note changes, and no row when only a body changes", () => {
    // A keystroke changes one note's body. The row draws the title, so with primitives for props the
    // edit should not reach any row at all; a rename should reach exactly one. Either way the other
    // 199 rows must not re-render, and must not be rebuilt in the DOM.
    const counts = new Map<string, number>();
    const onRender = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
    const onOpen = () => {};
    const rows: Row[] = Array.from({ length: 200 }, (_, i) => ({ id: "note" + String(i).padStart(4, "0"), title: "Note " + i }));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => root.render(h(List, { rows, onOpen, onRender })));
    expect(counts.size).toBe(200);
    expect([...counts.values()].every((c) => c === 1)).toBe(true);
    const before = [...host.querySelectorAll("button")];

    const bodyEdited = rows.map((r, i) => (i === 7 ? { ...r } : r));
    act(() => root.render(h(List, { rows: bodyEdited, onOpen, onRender })));
    expect([...counts.entries()].filter(([, c]) => c > 1)).toEqual([]);

    const renamed = rows.map((r, i) => (i === 7 ? { ...r, title: "Note 7 renamed" } : r));
    act(() => root.render(h(List, { rows: renamed, onOpen, onRender })));
    expect([...counts.entries()].filter(([, c]) => c > 1).map(([id]) => id)).toEqual(["note0007"]);

    const after = [...host.querySelectorAll("button")];
    expect(after[0]).toBe(before[0]);
    expect(after[199]).toBe(before[199]);
    expect(after[7].textContent).toBe("Note 7 renamed");

    act(() => root.unmount());
    host.remove();
  });
});
