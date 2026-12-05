/** The one home for the size rules, so the store, the importer and the renderer cannot drift apart.
 *
 *  NOTE_CONTENT_LIMIT is what a note may hold. The renderer used to slice at 500,000 characters, so a
 *  note bigger than that was stored whole and shown with its tail silently missing: the text was there,
 *  the view was not. It now renders everything stored, and a very large note is shown in two steps with a
 *  visible control rather than cut. */
export const NOTE_CONTENT_LIMIT = 2_000_000;

/** Above this, the reader shows the first part and offers the rest. Measured on this renderer:
 *  2,000,000 characters take about a second of blocking work, which is a frozen phone. */
export const LARGE_NOTE_CHARS = 200_000;
