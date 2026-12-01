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

grove.bootstrap();
