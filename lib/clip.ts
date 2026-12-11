/** A clipped page, pictures and all.
 *
 *  The bookmark is made before any of this runs: the note exists with its link the moment a person presses
 *  Add, and this fills it in when the page arrives (components/App.tsx, addBookmark). That order is why
 *  every failure here is quiet: a page that cannot be read leaves a bookmark with its link, and a picture
 *  that cannot be fetched leaves a note that says how many were not kept.
 *
 *  The steps, in order, because the order is what makes the result right:
 *
 *  1. Find the pictures the page carries (lib/clip-pictures.ts), once each, resolved against the page.
 *  2. Fetch the ones that can be fetched and keep their bytes on the device, the same way a pasted picture is
 *     kept, so the note draws them with no network at all.
 *  3. Point the page's own markdown at those local copies.
 *  4. Compose the note's body (lib/bookmark-note.ts), which drops what is still remote, keeps the text, and
 *     says in one line how many pictures were not saved.
 */
import { bookmarkBody } from "./bookmark-note";
import { picturesIn, rewritePictures, savePictures, type PictureSave } from "./clip-pictures";
import { putFile } from "./attachments";
import type { PageRead } from "./page-read";

type Options = {
  fetchImpl?: typeof fetch;
  /** The store, injected for tests. Defaults to the app's own attachment store. */
  putFile?: (file: File) => Promise<{ id: string }>;
  signal?: AbortSignal;
  /** How many pictures to keep, and how many bytes they may add together. Defaults are the module's. */
  limit?: number;
  bytes?: number;
  /** Where a picture is fetched from. Defaults to the proxy in lib/clip-pictures.ts. */
  transport?: (url: string) => string;
};

/** The body a bookmark keeps for a page, with the page's pictures stored on the device. */
export async function clippedBody(url: string, page: PageRead | null, options: Options = {}): Promise<string> {
  if (!page?.content) return bookmarkBody(url, page);
  const pictures = picturesIn(page.content, url);
  if (pictures.length === 0) return bookmarkBody(url, page);

  const stored: PictureSave = await savePictures(pictures, {
    fetchImpl: options.fetchImpl,
    putFile: options.putFile ?? putFile,
    signal: options.signal,
    limit: options.limit,
    bytes: options.bytes,
    transport: options.transport,
  });
  const content = rewritePictures(page.content, stored.saved, url);
  const unsavedPictures = stored.failed.length + stored.dropped;
  return bookmarkBody(url, { title: page.title, content }, { unsavedPictures });
}
