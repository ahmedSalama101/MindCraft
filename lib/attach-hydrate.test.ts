import { describe, expect, it } from "vitest";
import { hydrateAttachments } from "./attach-hydrate";

/** The state a dead blob URL leaves in a browser: the element has finished, and it has no pixels. jsdom
 *  never loads anything, so the two values are set the way a failed load sets them. */
function breakImages() {
  for (const img of Array.from(document.querySelectorAll("img"))) {
    Object.defineProperty(img, "complete", { value: true, configurable: true });
    Object.defineProperty(img, "naturalWidth", { value: 0, configurable: true });
  }
}

/** jsdom never loads an image, so every `img` here is in the state a dead blob URL leaves in a browser:
 *  complete, and zero pixels wide. That is exactly the case the note used to draw as nothing. */
describe("a picture whose bytes are gone says so", () => {
  it("replaces a broken attachment image with the missing-file placeholder", () => {
    document.body.innerHTML = `<p>before <img class="attach-img" alt="photo.png" src="blob:dead"> after</p>`;
    breakImages();
    hydrateAttachments(document.body);
    expect(document.querySelector("img.attach-img")).toBeNull();
    expect(document.querySelector(".attach-missing")?.textContent).toBe("[missing file: photo.png]");
    // The words around it are untouched.
    expect(document.body.textContent).toBe("before [missing file: photo.png] after");
  });

  it("names an image with no alt text rather than leaving the bracket empty", () => {
    document.body.innerHTML = `<img class="attach-img" alt="" src="blob:dead">`;
    breakImages();
    hydrateAttachments(document.body);
    expect(document.querySelector(".attach-missing")?.textContent).toBe("[missing file: attachment]");
  });

  it("leaves everything that is not an attachment alone", () => {
    document.body.innerHTML = `<img src="https://example.com/a.png"><span class="attach-missing">[missing file: x]</span>`;
    hydrateAttachments(document.body);
    expect(document.querySelectorAll("img")).toHaveLength(1);
    expect(document.querySelectorAll(".attach-missing")).toHaveLength(1);
  });
});
