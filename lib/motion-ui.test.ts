/** The motion layer's two decisions, driven the way a person drives them.
 *
 *  The CSS in app/globals.css is the animation; this file is about the two things JavaScript owns and
 *  CSS cannot: *when* motion is allowed to start (never on the first paint), and *how long* a closing
 *  surface stays in the document so its exit has something to play on. Both are timing behaviour, so the
 *  failures these tests guard against are the ones a screenshot cannot see: an app that fades its own
 *  first screen in, a palette that vanishes on the frame Escape lands, and a surface that closes twice
 *  because the person pressed Escape and clicked outside.
 *
 *  The first-paint test runs first and on its own, because "has the app painted yet" is a fact about the
 *  page rather than about a component: once anything in this file has waited two frames, it is true for
 *  everything that mounts afterwards.
 */
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOTION, prefersReducedMotion, useEnter, useMotionReady, useSurface } from "@/components/motion";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root | null = null;

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Two frames, inside act(): the same pair the app waits for before it turns motion on. */
const frames = async () => {
  await act(async () => { await frame(); await frame(); });
};

const mount = async (element: React.ReactElement) => {
  root = createRoot(container);
  await act(async () => { root?.render(element); });
};

/** jsdom has no matchMedia, and the app reads it to honour the reduced-motion preference. */
const motionQuery = (reduced: boolean) => {
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
};

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  delete document.documentElement.dataset.motion;
  motionQuery(false);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = null;
  container.remove();
  delete document.documentElement.dataset.motion;
});

describe("when motion starts", () => {
  /** The app's own shape: a surface that is on screen before the first paint, and one opened later. */
  const Later = () => createElement("span", { id: "second", className: useEnter() || "none" });
  const Probe = () => {
    useMotionReady();
    const [late, setLate] = useState(false);
    return createElement("div", null,
      createElement("span", { id: "first", className: useEnter() || "none" }),
      createElement("button", { id: "later", onClick: () => setLate(true) }),
      late ? createElement(Later) : null,
    );
  };

  it("does not move the first paint, and moves everything opened after it", async () => {
    await mount(createElement(Probe));
    const cls = (id: string) => container.querySelector(id)?.className;
    expect(document.documentElement.dataset.motion, "nothing is armed before the first frame is painted").toBeUndefined();
    expect(cls("#first"), "the surface the app opened on does not fade in").toBe("none");

    await frames();
    expect(document.documentElement.dataset.motion, "armed once the app has painted").toBe("on");

    await act(async () => { (container.querySelector("#later") as HTMLButtonElement).click(); });
    expect(cls("#second"), "a surface opened by a person arrives with its entrance").toBe("motion-in");
    expect(cls("#first"), "and the first screen is still not animating").toBe("none");
  });
});

describe("how a surface leaves", () => {
  const Surface = ({ onClose, ms }: { onClose: () => void; ms?: number }) => {
    const { state, closing, close } = useSurface(onClose, ms);
    return createElement("button", {
      id: "surface",
      "data-state": state,
      className: closing ? "motion-leaving" : "",
      onClick: close,
    }, state);
  };
  const el = () => container.querySelector("#surface") as HTMLButtonElement;

  it("starts closed, opens on the next frame, and stays mounted for the length of its exit", async () => {
    const onClose = vi.fn();
    await mount(createElement(Surface, { onClose, ms: 40 }));
    expect(el().dataset.state, "the first frame is the closed state the transition starts from").toBe("closed");
    await frames();
    expect(el().dataset.state).toBe("open");

    await act(async () => { el().click(); });
    expect(el().dataset.state, "the surface turns to leave at once").toBe("closed");
    expect(el().className, "and takes no pointer while it goes").toContain("motion-leaving");
    expect(onClose, "the caller is not told to unmount yet").not.toHaveBeenCalled();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(onClose, "unmounted once the exit has played").toHaveBeenCalledTimes(1);
  });

  it("closes once, however many times it is dismissed", async () => {
    const onClose = vi.fn();
    await mount(createElement(Surface, { onClose, ms: 30 }));
    await frames();
    await act(async () => { el().click(); el().click(); el().click(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 70)); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("goes at once under the reduced-motion preference", async () => {
    motionQuery(true);
    expect(prefersReducedMotion()).toBe(true);
    const onClose = vi.fn();
    await mount(createElement(Surface, { onClose, ms: 500 }));
    await frames();
    await act(async () => { el().click(); });
    expect(onClose, "no wait when there is no exit to play").toHaveBeenCalledTimes(1);
  });

  it("keeps every duration under the 200ms a person's own action is allowed to take", () => {
    expect(MOTION.micro).toBeLessThan(MOTION.standard);
    expect(MOTION.standard).toBeLessThan(MOTION.overlay);
    expect(MOTION.overlay).toBeLessThan(200);
  });
});
