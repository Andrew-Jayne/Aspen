import { Enum, type EnumValue, Model, Shape, type ShapeValue } from "aspen";

export const Theme = Enum.define({ LIGHT: "light", DARK: "dark" });
export type Theme = EnumValue<typeof Theme>;

export const Level = Enum.define({
  INFO: "info",
  WARN: "warn",
  ERROR: "error",
});
export type Level = EnumValue<typeof Level>;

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
