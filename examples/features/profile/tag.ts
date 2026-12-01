import { View } from "aspen";
import TAG_HTML from "@/features/profile/tag.html?raw";

export const TagView = View.define({
  html: TAG_HTML,
  refs: {
    label: HTMLSpanElement,
    mounted: HTMLElement,
    remove: HTMLButtonElement,
  },
  setup(view, props: { tag: string; onRemove: (tag: string) => void }) {
    view.refs.label.textContent = props.tag;
    view.refs.mounted.textContent = `mounted ${new Date().toLocaleTimeString()}`;
    view.on(view.refs.remove, "click", () => {
      props.onRemove(props.tag);
    });
  },
});
