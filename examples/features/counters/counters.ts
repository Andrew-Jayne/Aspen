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
    const burstSize = Number(Dom.getData(view.refs.burst, "burst"));
    if (Number.isInteger(burstSize) === false || burstSize < 1) {
      throw new Error(
        `data-burst must be a positive integer, got ${burstSize}`,
      );
    }

    view.bind(Bind.text(persistCount, view.refs.persistCount));
    view.bind(Bind.text(sessionCount, view.refs.sessionCount));

    view.on(view.refs.increment, "click", () => {
      void persistCount.modify((count) => count + 1);
    });

    view.on(view.refs.burst, "click", async () => {
      const writes: Promise<void>[] = [];
      for (let step = 0; step < burstSize; step++) {
        writes.push(persistCount.modify((count) => count + 1));
      }
      Dom.showVariant(view.refs.status, "staged");
      await Promise.all(writes);
      Dom.showVariant(view.refs.status, "committed");
    });

    view.on(view.refs.resetPersist, "click", async () => {
      await persistCount.update(0);
      Dom.showVariant(view.refs.status, "reset");
    });

    view.on(view.refs.sessionIncrement, "click", () => {
      void sessionCount.update(sessionCount.value + 1);
    });
  },
});
