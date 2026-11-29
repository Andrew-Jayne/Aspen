import { Dom, View } from "aspen";
import BACKUP_HTML from "@/features/backup/backup.html?raw";
import { grove } from "@/grove.ts";

export const BackupView = View.define({
  html: BACKUP_HTML,
  refs: {
    exportButton: HTMLButtonElement,
    importButton: HTMLButtonElement,
    status: HTMLSpanElement,
    rejectReason: HTMLSpanElement,
    data: HTMLTextAreaElement,
  },
  setup(view) {
    const { status, data } = view.refs;

    // One call covers every tree in the grove.
    view.on(view.refs.exportButton, "click", () => {
      data.value = JSON.stringify(grove.exportPersistent(), null, 2);
      Dom.showVariant(status, "exported");
    });

    view.on(view.refs.importButton, "click", async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.value);
      } catch {
        Dom.showVariant(status, "invalidJson");
        return;
      }
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed) === true
      ) {
        Dom.showVariant(status, "notObject");
        return;
      }

      // Every value is checked against its leaf's shape before anything is
      // written, and the import commits as one transaction. The reason
      // names the field, so it's the one message that has to come from code.
      try {
        await grove.importPersistent(parsed as Record<string, unknown>);
      } catch (error) {
        view.refs.rejectReason.textContent = String(error);
        Dom.showVariant(status, "rejected");
        return;
      }
      Dom.showVariant(status, "imported");
    });
  },
});
