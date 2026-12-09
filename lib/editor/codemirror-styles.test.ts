/** The CSP allows exactly one stylesheet that is not a file: the one CodeMirror builds for the note editor.
 *
 *  CodeMirror generates its CSS in JavaScript and appends it as a <style> element, which `style-src 'self'`
 *  refuses. The app allows it by SHA-256 instead of opening the policy with 'unsafe-inline' or a nonce, and
 *  this test is what keeps that hash honest: it mounts the editor's own extension set in jsdom, reads the
 *  stylesheet it produced, and compares its hash with the constant the policy carries. Change the extension
 *  set and this fails, printing the hash the policy needs.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { editorExtensions } from "./codemirror-setup";

/** The hash the build actually ships, read out of the policy file itself rather than a copy of it. */
function shippedHash(): string {
  const source = readFileSync(resolve(process.cwd(), "scripts/csp-policy.mjs"), "utf8");
  const match = /CODEMIRROR_STYLE_HASH\s*=\s*"([^"]+)"/.exec(source);
  if (!match) throw new Error("scripts/csp-policy.mjs has no CODEMIRROR_STYLE_HASH");
  return match[1];
}

/** Every stylesheet the editor injected while it was mounted, in the order it injected them. */
function injectedStyles(): string[] {
  const before = new Set(Array.from(document.querySelectorAll("style")));
  const parent = document.createElement("div");
  document.body.append(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: "# Title\n\nSome **bold** and [[a link]]\n", extensions: editorExtensions() }),
  });
  const added = Array.from(document.querySelectorAll("style")).filter((style) => !before.has(style));
  const text = added.map((style) => style.textContent ?? "").filter(Boolean);
  view.destroy();
  parent.remove();
  return text;
}

describe("the stylesheet the policy allows", () => {
  it("is the one CodeMirror actually injects for the note editor", () => {
    const styles = injectedStyles();
    expect(styles.length).toBeGreaterThan(0);
    const hash = "sha256-" + createHash("sha256").update(styles.join("")).digest("base64");
    expect(`'${hash}'`).toBe(shippedHash());
  });
});
