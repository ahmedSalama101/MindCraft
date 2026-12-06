import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The rescue path is the one place in the app that runs while the device is holding notes the app could
 *  not read. A delete there would be the end of them, so the rule is checked against the source rather than
 *  trusted to review: nothing in these files may call a function that removes a record, a file or the
 *  device's contents. `archive` is how a losing copy is kept, and it is the only thing a choice writes over
 *  anything.
 *
 *  A scan, not a proof: it reads the files that make the path up, and a new file added to it has to be added
 *  here too. Comments are stripped first so a sentence explaining why nothing is deleted cannot fail it. */
const PATH_FILES = ["lib/rescue.ts", "lib/rescue-writes.ts", "lib/rescue-view.ts", "components/RescueSection.tsx"];

const DELETES = [
  /\bdeleteSpace\s*\(/,
  /\bdeleteDoc\s*\(/,
  /\bclearDocs\s*\(/,
  /\bclearFiles\s*\(/,
  /\bclearAllStored\s*\(/,
  /\beraseAll\b/,
  /\bdeleteFile\s*\(/,
  /\.delete\s*\(/,
];

function code(path: string): string {
  const source = readFileSync(join(process.cwd(), path), "utf8");
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
}

describe("nothing in the rescue path deletes", () => {
  it.each(PATH_FILES)("%s calls no delete", (path) => {
    const source = code(path);
    for (const pattern of DELETES) expect(source, `${path} matches ${pattern}`).not.toMatch(pattern);
  });

  it("scans the file that holds each part of the path", () => {
    // A path renamed out from under this test would otherwise pass by finding nothing: every file has to
    // still hold the function it is listed for.
    const anchors: Record<string, string> = {
      "lib/rescue.ts": "export async function rescueSurvey",
      "lib/rescue-writes.ts": "export async function withRescueWrite",
      "lib/rescue-view.ts": "export async function rescueNeeded",
      "components/RescueSection.tsx": "export default function RescueSection",
    };
    for (const [path, anchor] of Object.entries(anchors)) expect(code(path), path).toContain(anchor);
  });
});
