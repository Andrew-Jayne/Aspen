import { StateGrove } from "aspen";
import { ActivityTree, BankTree, SettingsTree, UserTree } from "@/trees.ts";

export class DemoGrove extends StateGrove {
  settings = SettingsTree;
  activity = ActivityTree;
  user = UserTree;
  bank = BankTree;
}

export const grove = await DemoGrove.create();
