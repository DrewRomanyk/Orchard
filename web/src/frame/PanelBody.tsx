import { useLayoutEffect, type ReactNode, type RefCallback } from "react";
import { createPortal } from "react-dom";
import { readsOn } from "../ui/holds.ts";

// A panel stands beside the page, or in its place where there is no room. What it shows moves from one to the other as it is:
// drawn anew, a field would lose the focus, the cursor and whatever it does not keep as a draft, and a thread the place that one reads.

/**
 * The browser that can keeps the focus and what a frame shows. In Safari the focus comes back by hand, and the frame loads again.
 * https://developer.mozilla.org/en-US/docs/Web/API/Element/moveBefore
 */
function move(box: Element, to: Element & { moveBefore?: (one: Element, before: null) => void }): void {
  if (box.isConnected && to.moveBefore) to.moveBefore(box, null);
  else to.append(box);
}

export interface PanelBox {
  box: Element;
  /** For the place that has it now. Page and frame learn of the room one after the other, so the old place can go before the new one is there. Meanwhile it waits at the end of the document. */
  into: RefCallback<HTMLElement>;
  /** Looks where the owner reads. What it gives ends that and takes the box away. */
  watch: () => () => void;
}

/** So long after the last scrolling, the owner reads. */
const STANDS = 100;

export function panelBox(): PanelBox {
  const box = document.createElement("div");
  // Whatever is in it stands as if it was right in the panel.
  box.className = "contents *:shrink-0";
  // Its title sticks to the upper edge, and one reads below that.
  const edge = () => box.querySelector("[data-slot=panel-title]")?.getBoundingClientRect().bottom ?? 0;
  const scrolls = () => box.closest("[data-panel] [role=tabpanel]") ?? document.documentElement;
  let back: (() => void) | undefined;
  // What has the focus, though the owner has scrolled away from it.
  let left: Element | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    box,
    into: (place) => {
      if (!place) return undefined;
      const el = document.activeElement;
      const was = el instanceof HTMLElement && box.contains(el) ? el : undefined;
      move(box, place);
      clearTimeout(timer);
      back?.();
      if (was) {
        // A field still knows its cursor.
        if (document.activeElement !== was) was.focus({ preventScroll: true });
        if (was !== left) was.scrollIntoView({ block: "nearest" });
      }
      return () => {
        // The new place has it already, or the panel has closed.
        if (box.parentNode !== place) return;
        // React gives the focus back to what had it before, as long as that is in the document.
        move(box, document.body);
      };
    },
    watch: () => {
      // Once the window has another width it is too late: all lines are broken anew by then, before anybody hears of it.
      const look = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          back = readsOn(box, scrolls, edge);
          const has = document.activeElement!, { top, bottom } = has.getBoundingClientRect();
          left = bottom <= edge() || top >= innerHeight ? has : undefined;
        }, STANDS);
      };
      document.addEventListener("scroll", look, { capture: true, passive: true });
      return () => {
        clearTimeout(timer);
        document.removeEventListener("scroll", look, true);
        box.remove();
        back = left = undefined;
      };
    },
  };
}

/** Where the box goes. */
export const PanelPlace = ({ of }: { of: PanelBox }) => <div ref={of.into} className="contents" />;

/** Draws into the box. It stands behind both places, so that its own effects find it there. */
export function PanelBody({ of, children }: { of: PanelBox; children: ReactNode }) {
  useLayoutEffect(of.watch, [of]);
  return createPortal(children, of.box);
}
