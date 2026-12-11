/** A reference to a file this device does not have draws nothing at all, which reads as a note that quietly
 *  lost a line: the list preview shows a raw `attach:` id, and the note shows blank where the picture was.
 *  Neither is the truth. This walks the rendered prose after it paints and puts the placeholder where the
 *  bytes are not, so the note says "missing file" instead of saying nothing.
 *
 *  It covers the two ways an attachment can fail to draw: a reference with no stored file behind it (the
 *  renderer already emits the placeholder, so nothing to do), and a stored id whose blob URL is dead - a
 *  picture that was deleted, or a store restored without its bytes. The second one only shows up once the
 *  browser has tried to load it, which is why this runs on the live DOM.
 */
export const MISSING_CLASS = "attach-missing";

function placeholder(name: string): HTMLElement {
  const span = document.createElement("span");
  span.className = MISSING_CLASS;
  span.textContent = `[missing file: ${name || "attachment"}]`;
  return span;
}

export function hydrateAttachments(root: ParentNode): void {
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>("img.attach-img"))) {
    const name = img.getAttribute("alt") || "attachment";
    const fail = () => {
      if (!img.isConnected) return;
      img.replaceWith(placeholder(name));
    };
    if (img.complete && img.naturalWidth === 0) fail();
    else img.addEventListener("error", fail, { once: true });
  }
}
