import { Shape } from "./shape.ts";

type EnumMembers = Readonly<Record<string, string>>;

type EnumValue<Enumeration> =
  Enumeration extends Enum<infer Members> ? Members[keyof Members] : never;

type EnumKey<Members extends EnumMembers> = keyof Members & string;

/**
 * A frozen set of named string values that checks itself at runtime, so a
 * stored, imported or user-supplied string can be proven to be one of them.
 *
 *   const Theme = Enum.define({ LIGHT: "light", DARK: "dark" });
 *   type Theme = EnumValue<typeof Theme>;
 *
 * Members are the only enumerable properties (Object.values(Theme) lists the
 * values). Keys must be UPPER_SNAKE_CASE so they never collide with the
 * lowercase helpers, which are bound and safe to pass by reference:
 * values.filter(Theme.has).
 */
class Enum<Members extends EnumMembers> {
  // ES private fields stay out of Object.keys / Object.values.
  readonly #keys: readonly EnumKey<Members>[];
  readonly #values: readonly Members[keyof Members][];
  readonly #keysByValue: ReadonlyMap<string, EnumKey<Members>>;
  readonly #shape: Shape<Members[keyof Members]>;

  private static readonly KEY_PATTERN = /^[A-Z][A-Z0-9_]*$/;
  private static readonly BOUND_METHODS = [
    "has",
    "ensure",
    "keyOf",
    "next",
  ] as const;

  private constructor(members: Members) {
    const keysByValue = new Map<string, EnumKey<Members>>();
    for (const [key, value] of Object.entries(members)) {
      Object.defineProperty(this, key, {
        value,
        enumerable: true,
        configurable: false,
        writable: false,
      });
      keysByValue.set(value, key);
    }
    this.#keys = Object.freeze([...keysByValue.values()]);
    this.#values = Object.freeze([
      ...keysByValue.keys(),
    ]) as readonly Members[keyof Members][];
    this.#keysByValue = keysByValue;
    this.#shape = Shape.enum(this);

    for (const method of Enum.BOUND_METHODS) {
      Object.defineProperty(this, method, {
        value: this[method].bind(this),
        enumerable: false,
        configurable: false,
        writable: false,
      });
    }
    Object.freeze(this);
  }

  // Getters

  public get keys(): readonly EnumKey<Members>[] {
    return this.#keys;
  }

  public get values(): readonly Members[keyof Members][] {
    return this.#values;
  }

  // Public methods

  public has(value: unknown): value is Members[keyof Members] {
    if (typeof value !== "string") return false;
    return this.#keysByValue.has(value);
  }

  /** Returns the value typed as a member, or throws a TypeError naming it. */
  public ensure(value: unknown, name: string): Members[keyof Members] {
    return this.#shape.ensure(value, name);
  }

  public keyOf(value: Members[keyof Members]): EnumKey<Members> {
    return this.#keysByValue.get(
      this.ensure(value, "keyOf() value"),
    ) as EnumKey<Members>;
  }

  /** The member after this one in declaration order, wrapping to the first. */
  public next(value: Members[keyof Members]): Members[keyof Members] {
    return this.#values[
      (this.#values.indexOf(this.ensure(value, "next() value")) + 1) %
        this.#values.length
    ] as Members[keyof Members];
  }

  // Public static methods

  public static define<const Members extends EnumMembers>(
    members: Members,
  ): Enum<Members> & Readonly<Members> {
    if (typeof members !== "object" || members === null) {
      throw new Error("[Aspen] Enum.define() needs an object of members");
    }
    const entries = Object.entries(members as Record<string, unknown>);
    if (entries.length === 0) {
      throw new Error("[Aspen] Enum.define() needs at least one member");
    }
    const seen = new Map<string, string>();
    for (const [key, value] of entries) {
      if (Enum.KEY_PATTERN.test(key) === false) {
        throw new Error(
          `[Aspen] Enum key "${key}" must be UPPER_SNAKE_CASE, such as ${key.toUpperCase()}`,
        );
      }
      if (typeof value !== "string" || value === "") {
        throw new Error(
          `[Aspen] Enum member ${key} must be a non-empty string, got ${JSON.stringify(value)}`,
        );
      }
      const earlier = seen.get(value);
      if (earlier !== undefined) {
        throw new Error(
          `[Aspen] Enum members ${earlier} and ${key} share the value "${value}"`,
        );
      }
      seen.set(value, key);
    }
    return new Enum(members) as Enum<Members> & Readonly<Members>;
  }
}

export type { EnumMembers, EnumValue };
export { Enum };
