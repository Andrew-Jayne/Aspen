import { Bind, type StateLeaf, View } from "aspen";
import GRID_HTML from "@/features/polling/grid.html?raw";
import type { Point } from "@/types.ts";

/** Where a window coordinate falls across the grid, as a CSS percentage. */
function share(coordinate: number, span: number): string {
  if (span <= 0) return "0%";
  return `${Math.min(100, Math.max(0, (coordinate / span) * 100)).toFixed(2)}%`;
}

// The window shrunk onto a grid: the crosshair and dot sit where the cursor
// is in the window. It lives only as long as a polling session: the session
// mounts it with `using`, so it unmounts and unbinds when the session ends.
export const GridView = View.define({
  html: GRID_HTML,
  refs: {
    vertical: HTMLDivElement,
    horizontal: HTMLDivElement,
    dot: HTMLDivElement,
    label: HTMLSpanElement,
  },
  setup(view, props: { cursor: StateLeaf<Point> }) {
    const { cursor } = props;

    view.bind(
      Bind.attribute(
        cursor,
        view.refs.vertical,
        "style",
        (point) => `left: ${share(point.left, window.innerWidth)}`,
      ),
    );
    view.bind(
      Bind.attribute(
        cursor,
        view.refs.horizontal,
        "style",
        (point) => `top: ${share(point.top, window.innerHeight)}`,
      ),
    );
    view.bind(
      Bind.attribute(
        cursor,
        view.refs.dot,
        "style",
        (point) =>
          `left: ${share(point.left, window.innerWidth)}; top: ${share(point.top, window.innerHeight)}`,
      ),
    );
    view.bind(
      Bind.text(
        cursor,
        view.refs.label,
        (point) => `x ${point.left}, y ${point.top}`,
      ),
    );
  },
});
