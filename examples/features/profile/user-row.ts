import { Bind, type StateLeaf, View } from "aspen";
import USER_ROW_HTML from "@/features/profile/user-row.html?raw";
import type { Profile } from "@/types.ts";

export const UserRowView = View.define({
  html: USER_ROW_HTML,
  refs: {
    row: HTMLLIElement,
    select: HTMLButtonElement,
    initials: HTMLSpanElement,
    name: HTMLSpanElement,
  },
  setup(view, props: { profile: Profile; activeId: StateLeaf<string> }) {
    const { profile, activeId } = props;
    view.refs.initials.textContent = profile.initials;
    view.refs.name.textContent = profile.name;

    view.bind(
      Bind.toggleClass(
        activeId,
        view.refs.row,
        "is-active",
        (id) => id === profile.id,
      ),
    );
    view.on(view.refs.select, "click", () => {
      void activeId.update(profile.id);
    });
  },
});
