import { Shape, StateLeaf, StateTree } from "aspen";
import {
  Level,
  NotificationShape,
  PointShape,
  Profile,
  Theme,
} from "@/types.ts";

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

  minLevel = StateLeaf.enum(Level, { default: Level.INFO });

  notification = StateLeaf.object(NotificationShape, {
    persistent: false,
    default: { id: "", message: "", level: Level.INFO },
  });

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

  profiles = StateLeaf.array(Shape.model(Profile), {
    default: [
      new Profile({ id: "klaus", name: "Klaus", bio: "", tags: [] }),
      new Profile({ id: "walter", name: "Walter", bio: "", tags: [] }),
      new Profile({ id: "stein", name: "Stein", bio: "", tags: [] }),
    ],
  });

  activeId = StateLeaf.string({ persistent: false, default: "klaus" });
}
