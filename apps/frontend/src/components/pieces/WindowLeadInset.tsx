/**
 * Inside a dock window (`?pom-window=1`): the window's traffic lights sit over
 * the screen's top left corner, since the title bar hides (`windows.tsx`).
 * So the row at the top of the screen - its tab row, or its header - starts
 * past them. Any tab row (`.pom-tabs`), `header` or `[data-window-lead]`
 * whose box starts within the lights' corner gets that much left padding;
 * one that moves away gets its own padding back. Nested rows are left alone
 * once an ancestor took the room. It draws nothing.
 */
import { useEffect } from "react";

/** The lights' width plus a margin, in CSS pixels. */
export const WINDOW_LIGHTS_INSET = 76;
/** The lights' row height: a row starting below it is not under them. */
const LIGHTS_BOTTOM = 36;
const CANDIDATES = ".pom-tabs:not(.pom-tabs-inner), header, [data-window-lead]";
const APPLIED = "windowLeadApplied";

function applyInset() {
  for (const element of Array.from(document.querySelectorAll<HTMLElement>(CANDIDATES))) {
    const applied = element.dataset[APPLIED] !== undefined;
    const box = element.getBoundingClientRect();
    const underLights = box.top < LIGHTS_BOTTOM && box.bottom > 0 && box.left < WINDOW_LIGHTS_INSET && box.width > 160;
    const insideApplied = element.parentElement?.closest(`[data-window-lead-applied]`);
    if (underLights && !insideApplied) {
      if (applied) continue;
      const own = parseFloat(getComputedStyle(element).paddingLeft) || 0;
      element.dataset[APPLIED] = element.style.paddingLeft;
      element.style.paddingLeft = `${Math.max(own, WINDOW_LIGHTS_INSET - box.left)}px`;
    } else if (applied) {
      element.style.paddingLeft = element.dataset[APPLIED] ?? "";
      delete element.dataset[APPLIED];
    }
  }
}

export function WindowLeadInset() {
  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(applyInset);
    };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, []);
  return null;
}
