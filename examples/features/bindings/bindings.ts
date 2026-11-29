import { Bind, View } from "aspen";
import BINDINGS_HTML from "@/features/bindings/bindings.html?raw";
import { grove } from "@/grove.ts";
import { Level } from "@/types.ts";

export const BindingsView = View.define({
  html: BINDINGS_HTML,
  refs: {
    nickname: HTMLInputElement,
    nicknameEcho: HTMLElement,
    volume: HTMLInputElement,
    volumeEcho: HTMLElement,
    compact: HTMLInputElement,
    level: HTMLSelectElement,
  },
  setup(view) {
    const { compact, volume } = grove.settings;
    const { nickname } = grove.user;

    // Two-way: typing updates the leaf; the echo follows the leaf.
    view.bind(Bind.value(nickname, view.refs.nickname));
    view.bind(Bind.text(nickname, view.refs.nicknameEcho));

    // Text the leaf rejects (11, "abc") sets aria-invalid and snaps back.
    view.bind(Bind.value(volume, view.refs.volume));
    view.bind(Bind.text(volume, view.refs.volumeEcho));

    view.bind(Bind.checked(compact, view.refs.compact));
    view.bind(Bind.toggleClass(compact, document.body, "compact"));

    // Options come from the enum, so the markup can't list a level that
    // isn't one.
    view.refs.level.replaceChildren(
      ...Level.values.map((level) => new Option(level, level)),
    );
    view.bind(Bind.value(grove.activity.minLevel, view.refs.level));
  },
});
