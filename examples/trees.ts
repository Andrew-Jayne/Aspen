import { Shape, StateLeaf, StateTree } from "aspen";
import {
  Level,
  NotificationShape,
  PointShape,
  Profile,
  Theme,
} from "@/types.ts";

// Each tree owns one area of the app. A grove needs every tree's namespace to
// be distinct and not a prefix of another's, so they share "demo." but end in
// different segments.

export class SettingsTree extends StateTree {
  namespace = "demo.settings:";

  theme = StateLeaf.enum(Theme, {
    bootMirror: true,
    default: Theme.LIGHT,
  });

  compact = StateLeaf.boolean({ default: false });

  volume = StateLeaf.number({
    default: 5,
    allowed: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  });
}

export class ActivityTree extends StateTree {
  namespace = "demo.activity:";

  persistCount = StateLeaf.number({ default: 0 });

  sessionCount = StateLeaf.number({ persistent: false, default: 0 });

  // The quietest notification level that still gets a toast.
  minLevel = StateLeaf.enum(Level, { default: Level.INFO });

  notification = StateLeaf.object(NotificationShape, {
    persistent: false,
    default: { id: "", message: "", level: Level.INFO },
  });

  // Ephemeral: where the polling session last saw the cursor.
  cursor = StateLeaf.object(PointShape, {
    persistent: false,
    default: { left: 0, top: 0 },
  });

  watching = StateLeaf.boolean({ persistent: false, default: false });
}

export class BankTree extends StateTree {
  namespace = "demo.bank:";

  checking = StateLeaf.number({ default: 100 });

  savings = StateLeaf.number({ default: 0 });
}

export class UserTree extends StateTree {
  namespace = "demo.user:";

  nickname = StateLeaf.string({ default: "Klaus" });

  // Every user, stored as plain data and rebuilt into Profile models on read.
  profiles = StateLeaf.array(Shape.model(Profile), {
    default: [
      new Profile({ id: "klaus", name: "Klaus", bio: "", tags: [] }),
      new Profile({ id: "walter", name: "Walter", bio: "", tags: [] }),
      new Profile({ id: "stein", name: "Stein", bio: "", tags: [] }),
    ],
  });

  // Ephemeral, so each tab can have a different user open.
  activeId = StateLeaf.string({ persistent: false, default: "klaus" });
}
