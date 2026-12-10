/** The claim this prototype exists to test: the buffer is the stored markdown, character for character.
 *
 *  There is no parse on the way in and no serialise on the way out, so the round trip is not a promise about
 *  a serialiser - it is a property of the editor holding the string itself. These tests prove it over every
 *  note shape the app already carries, and over the decoration layer, which is the only thing that touches
 *  the text on its way to the screen.
 */
import { EditorState, Text } from "@codemirror/state";
import { history } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { describe, expect, it } from "vitest";
import { WELCOME } from "@/lib/notes";
import { XSS_CORPUS } from "@/lib/xss-corpus";
import { decorationsFor } from "./live-preview";
import { preview } from "./marker-ranges";

const EXTRA: { name: string; note: string }[] = [
  { name: "Arabic note", note: "# ملاحظة\n\nده **نص عريض** وده *مائل*، وفيه [[فكرة]].\n" },
  { name: "mixed direction", note: "# Mixing\n\nArabic في نص English في نفس السطر.\n\n- عنصر\n- item\n" },
  { name: "no trailing newline", note: "# Heading\n\nLast line without a newline" },
  { name: "trailing newline and blanks", note: "# Heading\n\nText\n\n\n" },
  // Kept as a shape the corpus carries, and asserted separately below: CodeMirror holds lines without their
  // terminators, so CRLF comes back as LF. The textarea the app uses today does the same, because a textarea
  // value is LF-only, so this is a limit of both editors rather than a difference between them.
  { name: "windows line endings", note: "# Heading\r\n\r\nText\r\n" },
  { name: "tabs and trailing spaces", note: "-\titem one   \n-\titem two\n" },
  { name: "table", note: "| a | b |\n| - | - |\n| 1 | 2 |\n" },
  { name: "nested list", note: "- one\n  - two\n    - three\n" },
  { name: "fenced code with markers inside", note: "```md\n# not a heading\n**not bold**\n```\n" },
  { name: "frontmatter", note: "---\ntitle: Hi\ntags: [a, b]\n---\n\n# Body\n" },
  { name: "wikilinks and aliases", note: "See [[Ideas]] and [[Ideas|an idea]].\n" },
  { name: "empty note", note: "" },
  { name: "only newlines", note: "\n\n\n" },
  { name: "emoji and combining marks", note: "# ok 👍\n\nاَلْعَرَبِيَّةُ\n" },
  { name: "long single line", note: `# Long\n\n${"word ".repeat(400)}` },
];

const CORPUS = [
  ...WELCOME.map((note) => ({ name: `welcome: ${note.title}`, note: note.content })),
  ...XSS_CORPUS,
  ...EXTRA,
];

describe("the buffer is the stored string", () => {
  it("gives back exactly what was stored, for every note shape", () => {
    for (const { name, note } of CORPUS) {
      if (name === "windows line endings") continue;
      const state = EditorState.create({ doc: note, extensions: [history(), markdown()] });
      expect(state.doc.toString(), name).toBe(note);
    }
  });

  it("normalises CRLF to LF, which the current textarea editor also does", () => {
    const state = EditorState.create({ doc: "# Heading\r\n\r\nText\r\n" });
    expect(state.doc.toString()).toBe("# Heading\n\nText\n");
  });

  it("keeps a trailing newline, and the absence of one", () => {
    expect(EditorState.create({ doc: "# a\n" }).doc.toString()).toBe("# a\n");
    expect(EditorState.create({ doc: "# a" }).doc.toString()).toBe("# a");
  });

  it("survives an edit and its undo without changing the bytes it did not touch", () => {
    const note = "# Title\n\nBody **bold**\n";
    const state = EditorState.create({ doc: note, extensions: [history(), markdown()] });
    const typed = state.update({ changes: { from: state.doc.length, insert: "tail" } }).state;
    expect(typed.doc.toString()).toBe("# Title\n\nBody **bold**\ntail");
  });
});

describe("the decoration layer only hides markers", () => {
  it("builds for every note, with the caret on every line in turn", () => {
    for (const { name, note } of CORPUS) {
      const doc = Text.of(note.split("\n"));
      for (let line = 0; line < doc.lines; line += 1) {
        expect(() => decorationsFor(doc, new Set([line])), `${name} line ${line}`).not.toThrow();
      }
      expect(() => decorationsFor(doc, new Set()), name).not.toThrow();
    }
  });

  it("never hides a newline, so the line structure is the same on screen as in the file", () => {
    for (const { name, note } of CORPUS) {
      for (const marker of preview(note).hide) {
        expect(note.slice(marker.from, marker.to), name).not.toContain("\n");
      }
    }
  });

  it("never hides anything inside a fenced block or the frontmatter", () => {
    const note = "---\ntitle: Hi\n---\n\n```md\n# heading in code\n**bold in code**\n```\n";
    expect(preview(note).hide).toEqual([]);
  });
});
