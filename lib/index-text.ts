/** The text search matches against and a snippet is cut from.
 *
 *  Two kinds of characters are in a note but are not part of what it says: the frontmatter block, which is
 *  the note's properties, and `%%comments%%`, which the reader never sees. Both are replaced by spaces
 *  rather than removed, so this is the note at the same length: a match found here is at the same offset
 *  in the note, which is what a snippet needs to cut the right words out of it.
 *
 *  A note with neither pays nothing: both masks return early on a note that cannot contain one.
 */
import { maskComments } from "./comments";
import { blankFrontmatter } from "./frontmatter";

export function indexableText(content: string): string {
  return maskComments(blankFrontmatter(content));
}
