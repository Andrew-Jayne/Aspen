import { Bind, View } from "aspen";
import PROFILE_HTML from "@/features/profile/profile.html?raw";
import {
  ProfileCardView,
  profileById,
} from "@/features/profile/profile-card.ts";
import { UserRowView } from "@/features/profile/user-row.ts";
import { grove } from "@/grove.ts";
import { Profile } from "@/types.ts";

export const ProfileView = View.define({
  html: PROFILE_HTML,
  refs: {
    users: HTMLUListElement,
    add: HTMLButtonElement,
    card: HTMLDivElement,
  },
  setup(view) {
    const { profiles, activeId } = grove.user;
    let openedNew = "";

    view.bind(
      Bind.views(profiles, view.refs.users, {
        items: (list) => list,
        key: (profile) => profile.id,
        view: UserRowView,
        props: (profile) => ({ profile, activeId }),
      }),
    );

    // One card at a time: picking another user replaces it, which unmounts
    // the old card and everything it bound.
    function showActiveUser(): void {
      const profile = profileById(profiles.value, activeId.value);
      ProfileCardView.replace(view.refs.card, {
        profileId: profile.id,
        isNew: profile.id === openedNew,
      });
      openedNew = "";
    }
    showActiveUser();
    view.listen(activeId, showActiveUser);

    view.on(view.refs.add, "click", async () => {
      const created = new Profile({
        id: crypto.randomUUID(),
        name: "New user",
        bio: "",
        tags: [],
      });
      openedNew = created.id;
      // One transaction: the user is added and opened together.
      await grove.transaction(() => {
        void profiles.update([...profiles.value, created]);
        void activeId.update(created.id);
      });
    });
  },
});
