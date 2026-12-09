import { describe, expect, it } from "vitest";
import { caretPointFrom } from "./caret-point";

/** A document that answers the way Firefox does: `caretPositionFromPoint` and no `caretRangeFromPoint`. */
function firefoxLike(node: Node, offset: number) {
  return { caretPositionFromPoint: () => ({ offsetNode: node, offset }) };
}

/** A document that answers the way Chrome and Safari do: a Range from `caretRangeFromPoint`. */
function blinkLike(node: Node, offset: number) {
  return { caretRangeFromPoint: () => ({ startContainer: node, startOffset: offset }) as Range };
}

describe("caretPointFrom", () => {
  const text = { textContent: "second paragraph" } as unknown as Node;

  /** The regression: Firefox has no `caretRangeFromPoint`, so asking only for that gave nothing, the editor
   *  fell back to the start of the block, and a tap anywhere in the note typed at its beginning. */
  it("answers in a browser that only has caretPositionFromPoint", () => {
    expect(caretPointFrom(firefoxLike(text, 6), 40, 200)).toEqual({ node: text, offset: 6 });
  });

  it("answers in a browser that only has caretRangeFromPoint", () => {
    expect(caretPointFrom(blinkLike(text, 6), 40, 200)).toEqual({ node: text, offset: 6 });
  });

  it("prefers the Range API where a browser has both", () => {
    const other = { textContent: "elsewhere" } as unknown as Node;
    const doc = { ...blinkLike(text, 6), ...firefoxLike(other, 2) };
    expect(caretPointFrom(doc, 40, 200)).toEqual({ node: text, offset: 6 });
  });

  it("is null when the browser has neither, so the caller keeps its own fallback", () => {
    expect(caretPointFrom({}, 40, 200)).toBeNull();
  });
});
