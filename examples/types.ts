import { Enum, type EnumValue, Model, Shape, type ShapeValue } from "aspen";

// Enums are runtime-checked, so a stored or imported value can be proven to be
// one of these, and code refers to Theme.DARK instead of the string "dark".
export const Theme = Enum.define({ LIGHT: "light", DARK: "dark" });
export type Theme = EnumValue<typeof Theme>;

export const Level = Enum.define({
  INFO: "info",
  WARN: "warn",
  ERROR: "error",
});
export type Level = EnumValue<typeof Level>;

// A model is a validated, frozen class that dumps to plain data for storage
// and is rebuilt from it on read, like a pydantic BaseModel. Getters and
// methods ride along; the leaf always hands back a real Profile.
export class Profile extends Model.of({
  id: Shape.string(),
  name: Shape.string(),
  bio: Shape.string(),
  tags: Shape.array(Shape.string()),
}) {
  get initials(): string {
    return this.name
      .split(" ")
      .map((word) => word.slice(0, 1))
      .join("");
  }
}

// Shapes keep the type at runtime. Leaves check every stored, imported and
// updated value against them field by field, and the TS type comes from the
// shape, so the two can't drift apart.

export const NotificationShape = Shape.object({
  id: Shape.string(),
  message: Shape.string(),
  level: Shape.enum(Level),
});
export type Notification = ShapeValue<typeof NotificationShape>;

export const PointShape = Shape.object({
  left: Shape.number(),
  top: Shape.number(),
});
export type Point = ShapeValue<typeof PointShape>;
