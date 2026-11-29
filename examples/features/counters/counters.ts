import { Bind, Dom, View } from "aspen";
import COUNTERS_HTML from "@/features/counters/counters.html?raw";
import { grove } from "@/grove.ts";

export const CountersView = View.define({
  html: COUNTERS_HTML,
  refs: {
    increment: HTMLButtonElement,
    burst: HTMLButtonElement,
    persistCount: HTMLElement,
    resetPersist: HTMLButtonElement,
    status: HTMLParagraphElement,
    sessionIncrement: HTMLButtonElement,
    sessionCount: HTMLElement,
  },
  setup(view) {
    const { persistCount, sessionCount } = grove.activity;
    // The burst size is written in counters.html, next to the label that
    // promises it, so the two can't drift apart.
    const burstSize = Number(Dom.getData(view.refs.burst, "burst"));
    if (Number.isInteger(burstSize) === false || burstSize < 1) {
      throw new Error(
        `data-burst must be a positive integer, got ${burstSize}`,
      );
    }

    view.bind(Bind.text(persistCount, view.refs.persistCount));
    view.bind(Bind.text(sessionCount, view.refs.sessionCount));

    // modify() re-runs inside the IndexedDB transaction on whatever is
    // stored, so clicks from two tabs add up instead of overwriting.
    view.on(view.refs.increment, "click", () => {
      void persistCount.modify((count) => count + 1);
    });

    // Writes made within a few milliseconds share one IndexedDB transaction:
    // the count jumps by the burst size at once and commits once.
    view.on(view.refs.burst, "click", async () => {
      const writes: Promise<void>[] = [];
      for (let step = 0; step < burstSize; step++) {
        writes.push(persistCount.modify((count) => count + 1));
      }
      Dom.showVariant(view.refs.status, "staged");
      await Promise.all(writes);
      Dom.showVariant(view.refs.status, "committed");
    });

    // A plain update: unlike +1, the result doesn't depend on what's stored,
    // so there's nothing for modify() to recompute. Other tabs follow.
    view.on(view.refs.resetPersist, "click", async () => {
      await persistCount.update(0);
      Dom.showVariant(view.refs.status, "reset");
    });

    view.on(view.refs.sessionIncrement, "click", () => {
      void sessionCount.update(sessionCount.value + 1);
    });
  },
});
