/** Whether Settings should look for a rescue at all, and which rescue screen a survey means.
 *
 *  The section exists for three states and nothing else: two copies that disagree, a list of notebooks that
 *  does not validate, and a copy a rescue already kept. Every other device must not see it, and must not pay
 *  for it either: the probe below reads the key listing, the index record and the old record, and reads a
 *  notebook's notes only when one of the three states is possible. Reading every notebook on every visit to
 *  Settings would make the section a cost on the device it is meant to stay out of the way of.
 */
import { SPACES_KEY, WORKSPACE_KEY, docKeys, readDoc } from "./store";
import { readSpaces, validateSpaces } from "./spaces";
import type { RescueSurvey } from "./rescue";

/** What a person is told when the list of notebooks does not validate. The validator's own words ("spaces is
 *  not a list") are not a sentence anybody acts on, so they live behind Details in the rescue section and
 *  both the banner and the section say this instead. One sentence, one place: the start puts it on the
 *  banner and the section puts it at the top of its damaged screen. */
export const DAMAGED_LIST =
  "The notebook list is damaged, so MindCraft cannot tell which notebooks are on this device. Nothing has been changed or deleted.";

/** True when the stored list exists and does not validate. The start's own refusal repeats the validator's
 *  lines, so the boot asks this before it puts that sentence on screen. A device that cannot be read at all
 *  is not a damaged list: the read throws here rather than answering. */
export async function indexIsDamaged(): Promise<boolean> {
  return (await readSpaces()).status === "invalid";
}

export async function rescueNeeded(): Promise<boolean> {
  try {
    const keys = await docKeys();
    // A copy a rescue kept is the state that has to stay on screen after a reload, so it alone is enough.
    if (keys.some((key) => key.startsWith("archive:"))) return true;
    const indexRaw = keys.includes(SPACES_KEY) ? await readDoc<unknown>(SPACES_KEY) : null;
    // The start refuses a list it cannot validate, so a record that does not validate is a dead end.
    if (indexRaw !== null && validateSpaces(indexRaw).index === null) return true;
    // A device with no notebook in a space has nothing to disagree with, and is not this section's business.
    if (!keys.some((key) => key.startsWith("workspace:"))) return false;
    const legacy = await readDoc<{ mirror?: true }>(WORKSPACE_KEY);
    // An unmarked old record beside a notebook in a space is the pair the start refuses when they differ.
    return legacy !== null && legacy.mirror !== true;
  } catch {
    // A probe that cannot read the device is a reason to look, not a reason to say nothing.
    return true;
  }
}

export type RescueMode = "damaged" | "conflict" | "archive" | "none";

/** The list first: a choice is refused while the list is damaged, so that screen has to come before the
 *  screen that offers the choice. */
export function rescueMode(survey: Pick<RescueSurvey, "conflict" | "index" | "archived">): RescueMode {
  if (survey.index.status === "invalid") return "damaged";
  if (survey.conflict) return "conflict";
  return survey.archived.length > 0 ? "archive" : "none";
}
