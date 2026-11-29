import { View } from "aspen";
import NOTIFICATIONS_HTML from "@/features/notifications/notifications.html?raw";
import { TOAST_VIEWS } from "@/features/notifications/toast.ts";
import { grove } from "@/grove.ts";
import { Level } from "@/types.ts";

const MESSAGES: Readonly<Record<Level, string>> = {
  [Level.INFO]: "Sync finished",
  [Level.WARN]: "Storage is getting full",
  [Level.ERROR]: "A write failed and was rolled back",
};

export const NotificationsView = View.define({
  html: NOTIFICATIONS_HTML,
  refs: {
    sendInfo: HTMLButtonElement,
    sendWarn: HTMLButtonElement,
    sendError: HTMLButtonElement,
    zone: HTMLDivElement,
  },
  setup(view) {
    const { notification, minLevel } = grove.activity;
    let sent = 0;
    let lastShown = "";

    function send(level: Level): void {
      sent += 1;
      void notification.update({
        id: crypto.randomUUID(),
        message: `${MESSAGES[level]} (#${sent})`,
        level,
      });
    }
    view.on(view.refs.sendInfo, "click", () => send(Level.INFO));
    view.on(view.refs.sendWarn, "click", () => send(Level.WARN));
    view.on(view.refs.sendError, "click", () => send(Level.ERROR));

    // bootstrap() re-runs listeners with the current value; only a new id
    // gets a toast. The level picks which view (and so which file) mounts.
    function showToast(): void {
      const current = notification.value;
      if (current.id === "" || current.id === lastShown) return;
      lastShown = current.id;
      // Enum members keep their declared order: info < warn < error.
      if (
        Level.values.indexOf(current.level) <
        Level.values.indexOf(minLevel.value)
      ) {
        return;
      }
      view.mount(TOAST_VIEWS[current.level], view.refs.zone, {
        notification: current,
      });
    }
    view.listen(notification, showToast);
  },
});
