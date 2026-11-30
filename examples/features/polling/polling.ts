import { Bind, Dom, View } from "aspen";
import { GridView } from "@/features/polling/grid.ts";
import POLLING_HTML from "@/features/polling/polling.html?raw";
import { grove } from "@/grove.ts";
import type { Point } from "@/types.ts";

const SAMPLE_INTERVAL_MS = 100;

function sessionVariant(watching: boolean): string {
  if (watching === true) {
    return "watching";
  }
  return "idle";
}

export const PollingView = View.define({
  html: POLLING_HTML,
  refs: {
    toggle: HTMLButtonElement,
    status: HTMLSpanElement,
    stoppedSamples: HTMLElement,
    stoppedRenders: HTMLElement,
    samples: HTMLElement,
    renders: HTMLElement,
    stage: HTMLDivElement,
  },
  setup(view) {
    const { cursor, watching } = grove.activity;
    const { toggle, status, samples, renders } = view.refs;
    let stop: (() => void) | null = null;

    view.bind(Bind.variant(watching, toggle, sessionVariant));

    view.on(toggle, "click", async () => {
      if (stop !== null) {
        stop();
        return;
      }

      let latest: Point = cursor.value;
      let sampleCount = 0;
      let renderCount = 0;
      samples.textContent = "0";
      renders.textContent = "0";
      function countRender(): void {
        renderCount += 1;
        renders.textContent = String(renderCount);
      }

      const session = new AbortController();
      window.addEventListener(
        "pointermove",
        (event) => {
          latest = {
            left: Math.round(event.clientX),
            top: Math.round(event.clientY),
          };
        },
        { signal: session.signal },
      );
      const timer = setInterval(() => {
        sampleCount += 1;
        samples.textContent = String(sampleCount);
        void cursor.update(latest);
      }, SAMPLE_INTERVAL_MS);
      session.signal.addEventListener("abort", () => clearInterval(timer), {
        once: true,
      });

      void watching.update(true);
      Dom.showVariant(status, "watching");

      {
        using _renders = cursor.listen(countRender);
        using _grid = view.mount(GridView, view.refs.stage, { cursor });
        await new Promise<void>((resolve) => {
          stop = resolve;
          view.signal.addEventListener("abort", () => resolve(), {
            once: true,
          });
        });
      }

      session.abort();
      stop = null;
      void watching.update(false);
      view.refs.stoppedSamples.textContent = String(sampleCount);
      view.refs.stoppedRenders.textContent = String(renderCount);
      Dom.showVariant(status, "stopped");
    });
  },
});
