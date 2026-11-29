import { Dom } from "aspen";
import { BackupView } from "@/features/backup/backup.ts";
import { BankView } from "@/features/bank/bank.ts";
import { BindingsView } from "@/features/bindings/bindings.ts";
import { CountersView } from "@/features/counters/counters.ts";
import { FooterView } from "@/features/footer/footer.ts";
import { NotificationsView } from "@/features/notifications/notifications.ts";
import { PersistenceView } from "@/features/persistence/persistence.ts";
import { PollingView } from "@/features/polling/polling.ts";
import { ProfileView } from "@/features/profile/profile.ts";
import { ThemeView } from "@/features/theme/theme.ts";
import { grove } from "@/grove.ts";

PersistenceView.mount(Dom.getElement("notices"));

// index.html is only a shell. Each feature is a View, mounted in page order.
for (const view of [
  ThemeView,
  CountersView,
  BankView,
  ProfileView,
  BindingsView,
  NotificationsView,
  PollingView,
  BackupView,
  FooterView,
]) {
  view.mount(Dom.getElement("app"));
}

// Binders render as they bind; bootstrap runs every leaf's onUpdate and
// listeners once more so plain listeners start from current state too.
grove.bootstrap();
