/** Golden fixtures for the round-trip tests, read from fixtures/document/ at the repository root.
 *
 *  They live outside `lib/` so that the tests, and later the sync code, read the same files: a fixture
 *  edited in one place cannot drift from the other. `manifest.json` names each file and says whether
 *  structure mode must reproduce it byte for byte (`lossless: true`), or whether the model is expected
 *  to keep the block's own source instead of normalising it (`lossless: false`).
 *
 *  The cases are the shapes a person actually writes: Arabic mixed with English, tables, tasks, code,
 *  wiki links with aliases, images, quotes, CRLF endings, setext headings, front matter, and the
 *  awkward ones (fences holding fence-like text, escaped pipes, tight table spacing, bidi controls
 *  beside Arabic-Indic digits). */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type Fixture = { name: string; markdown: string; lossless: boolean };

type Entry = { file: string; name: string; lossless: boolean };

const DIR = join(process.cwd(), "fixtures", "document");

const manifest: Entry[] = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8"));

export const FIXTURES: Fixture[] = manifest.map((entry) => ({
  name: entry.name,
  lossless: entry.lossless,
  markdown: readFileSync(join(DIR, entry.file), "utf8"),
}));

/** The fixture directory, for tests and tooling that need to point at the files themselves. */
export const FIXTURE_DIR = DIR;
