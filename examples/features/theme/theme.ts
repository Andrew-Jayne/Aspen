import { Bind, View } from "aspen";
import THEME_HTML from "@/features/theme/theme.html?raw";
import { grove } from "@/grove.ts";
import { Theme } from "@/types.ts";

export const ThemeView = View.define({
  html: THEME_HTML,
  refs: { toggle: HTMLButtonElement },
  setup(view) {
    const { theme } = grove.settings;
    view.bind(Bind.attribute(theme, document.documentElement, "data-theme"));
    view.bind(Bind.variant(theme, view.refs.toggle));
    view.on(view.refs.toggle, "click", () => {
      void theme.update(Theme.next(theme.value));
    });
  },
});
