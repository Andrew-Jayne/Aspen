import { View } from "aspen";
import ERROR_HTML from "@/features/notifications/toast-error.html?raw";
import INFO_HTML from "@/features/notifications/toast-info.html?raw";
import WARN_HTML from "@/features/notifications/toast-warn.html?raw";
import { Level, type Notification } from "@/types.ts";

type ToastProps = { notification: Notification };

/**
 * One toast per level, each from its own static file: the files differ in
 * markup, label and role, and share this setup. Every file declares the same
 * two refs, so the same code drives all three.
 *
 * A view can unmount itself. Whichever comes first, the dismiss button or
 * the timer, removes it; the other is cleaned up with it. A null lifetime
 * means it stays until dismissed.
 */
function defineToast(
  html: string,
  lifetimeMs: number | null,
): View<ToastProps> {
  return View.define({
    html,
    refs: { message: HTMLSpanElement, dismiss: HTMLButtonElement },
    setup(view, props: ToastProps) {
      view.refs.message.textContent = props.notification.message;
      view.on(view.refs.dismiss, "click", () => {
        view.unmount();
      });
      if (lifetimeMs !== null) {
        const timer = setTimeout(() => {
          view.unmount();
        }, lifetimeMs);
        view.bind(() => {
          clearTimeout(timer);
        });
      }
    },
  });
}

export const TOAST_VIEWS: Readonly<Record<Level, View<ToastProps>>> = {
  [Level.INFO]: defineToast(INFO_HTML, 4000),
  [Level.WARN]: defineToast(WARN_HTML, 7000),
  [Level.ERROR]: defineToast(ERROR_HTML, null),
};
