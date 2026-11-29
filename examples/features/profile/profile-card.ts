import { Bind, Dom, View } from "aspen";
import PROFILE_CARD_HTML from "@/features/profile/profile-card.html?raw";
import { TagView } from "@/features/profile/tag.ts";
import { grove } from "@/grove.ts";
import type { Profile } from "@/types.ts";

/**
 * The user with this id, or the first user if it's gone (another tab may
 * have removed it). The list always holds at least one user.
 */
export function profileById(profiles: readonly Profile[], id: string): Profile {
  const found = profiles.find((profile) => profile.id === id);
  if (found !== undefined) return found;
  return profiles[0] as Profile;
}

// One user, opened for editing. The section swaps in a new card when the
// active user changes, so a card only ever shows the one id it was given.
export const ProfileCardView = View.define({
  html: PROFILE_CARD_HTML,
  refs: {
    initials: HTMLSpanElement,
    name: HTMLElement,
    bio: HTMLParagraphElement,
    tags: HTMLUListElement,
    nameInput: HTMLInputElement,
    bioInput: HTMLTextAreaElement,
    tagInput: HTMLInputElement,
    save: HTMLButtonElement,
    remove: HTMLButtonElement,
    status: HTMLParagraphElement,
  },
  setup(view, props: { profileId: string; isNew: boolean }) {
    const { profiles, activeId } = grove.user;
    const { profileId } = props;
    const { nameInput, bioInput, tagInput, status } = view.refs;

    // Replaces this user in the list; every other user stays as it is.
    // modify() re-runs this on the stored list at commit, so an edit from
    // another tab to a different user isn't lost.
    function editProfile(change: (profile: Profile) => Profile): Promise<void> {
      return profiles.modify((list) =>
        list.map((profile) => {
          if (profile.id !== profileId) return profile;
          return change(profile);
        }),
      );
    }

    view.bind(
      Bind.text(
        profiles,
        view.refs.initials,
        (list) => profileById(list, profileId).initials,
      ),
    );
    view.bind(
      Bind.text(
        profiles,
        view.refs.name,
        (list) => profileById(list, profileId).name,
      ),
    );
    view.bind(
      Bind.text(
        profiles,
        view.refs.bio,
        (list) => profileById(list, profileId).bio,
      ),
    );
    view.bind(
      Bind.views(profiles, view.refs.tags, {
        items: (list) => profileById(list, profileId).tags,
        key: (tag) => tag,
        view: TagView,
        props: (tag) => ({
          tag,
          onRemove: (removed: string) => {
            void editProfile((profile) =>
              profile.with({
                tags: profile.tags.filter((existing) => existing !== removed),
              }),
            );
          },
        }),
      }),
    );

    // The form is a draft: it fills from the stored user and writes back
    // only on Save.
    function fillForm(): void {
      const profile = profileById(profiles.value, profileId);
      nameInput.value = profile.name;
      bioInput.value = profile.bio;
      tagInput.value = profile.tags.join(", ");
    }
    fillForm();
    view.listen(profiles, fillForm);
    if (props.isNew === true) {
      nameInput.select();
    }

    view.on(view.refs.save, "click", async () => {
      const name = nameInput.value.trim();
      if (name === "") {
        Dom.showVariant(status, "needsName");
        return;
      }
      // Read the form once; modify() may run its function twice.
      const bio = bioInput.value;
      // Keys in a keyed list must be unique.
      const tags = [
        ...new Set(
          tagInput.value
            .split(",")
            .map((tag) => tag.trim())
            .filter((tag) => tag.length > 0),
        ),
      ];
      await editProfile((profile) => profile.with({ name, bio, tags }));
      Dom.showVariant(status, "saved");
    });

    view.on(view.refs.remove, "click", async () => {
      const list = profiles.value;
      if (list.length === 1) {
        Dom.showVariant(status, "keepOne");
        return;
      }
      const remaining = list.filter((profile) => profile.id !== profileId);
      // One transaction: the selection moves and the user goes together.
      await grove.transaction(() => {
        void activeId.update((remaining[0] as Profile).id);
        void profiles.update(remaining);
      });
    });
  },
});
