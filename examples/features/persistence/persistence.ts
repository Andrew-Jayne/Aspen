import { View } from "aspen";
import PERSISTENCE_HTML from "@/features/persistence/persistence.html?raw";
import { grove } from "@/grove.ts";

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
