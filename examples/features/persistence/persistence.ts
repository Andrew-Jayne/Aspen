import { View } from "aspen";
import PERSISTENCE_HTML from "@/features/persistence/persistence.html?raw";
import { grove } from "@/grove.ts";

// Hidden until saving stops. Try it: delete the "aspen" database in DevTools
// (Application → IndexedDB), then click anything.
export const PersistenceView = View.define({
  html: PERSISTENCE_HTML,
  refs: { banner: HTMLDivElement },
  setup(view) {
    view.refs.banner.hidden = grove.persisting;
    view.bind(
      grove.onPersistenceLost(() => {
        view.refs.banner.hidden = false;
      }),
    );
  },
});
