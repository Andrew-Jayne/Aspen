import type { Enum, EnumMembers } from "./enum.ts";

type ShapeKind =
  | "string"
  | "number"
  | "boolean"
  | "enum"
  | "array"
  | "object"
  | "record"
  | "nullable"
  | "instance"
  | "model"
  | "union"
  | "literal";

type AnyShape = Shape<unknown, unknown, unknown>;

/** The runtime value a shape produces (model fields are model instances). */
type ShapeValue<Described> =
  Described extends Shape<infer Value, unknown, unknown> ? Value : never;

/** The plain data a shape dumps to (model fields are plain objects). */
type ShapeData<Described> =
  Described extends Shape<unknown, infer Data, unknown> ? Data : never;

/** What a shape accepts to build a value (model fields take either form). */
type ShapeInput<Described> =
  Described extends Shape<unknown, unknown, infer Input> ? Input : never;

type ShapeFields = Readonly<Record<string, AnyShape>>;

type FieldValues<Fields extends ShapeFields> = {
  readonly [Field in keyof Fields]: ShapeValue<Fields[Field]>;
};

type FieldData<Fields extends ShapeFields> = {
  readonly [Field in keyof Fields]: ShapeData<Fields[Field]>;
};

type FieldInputs<Fields extends ShapeFields> = {
  readonly [Field in keyof Fields]: ShapeInput<Fields[Field]>;
};

type UnionMembers = Readonly<Record<string, ShapeFields>>;

/** One member of a tagged union: its tag, then its own fields. */
type UnionMember<
  Tag extends string,
  Name,
  Fields extends ShapeFields,
  Pick extends "value" | "data" | "input",
> = {
  readonly [Field in Tag | keyof Fields]: Field extends Tag
    ? Name
    : Field extends keyof Fields
      ? Pick extends "value"
        ? ShapeValue<Fields[Field]>
        : Pick extends "data"
          ? ShapeData<Fields[Field]>
          : ShapeInput<Fields[Field]>
      : never;
};

type UnionOf<
  Tag extends string,
  Members extends UnionMembers,
  Pick extends "value" | "data" | "input",
> = {
  [Name in keyof Members & string]: UnionMember<Tag, Name, Members[Name], Pick>;
}[keyof Members & string];

type InstanceClass<Instance> = abstract new (...args: never[]) => Instance;

/** The parts of a Model class a shape needs; see Model.of(). */
interface ShapeableModel<Instance, Fields extends ShapeFields> {
  new (data: never): Instance;
  fields(): Fields;
}

type Parsed =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly problem: string };

/** Checks a value and builds its runtime form, or explains the first problem. */
type Parser = (value: unknown, path: string) => Parsed;

/** Turns a runtime value back into plain data. */
type Dumper = (value: unknown) => unknown;

/**
 * A runtime description of a value's type. TypeScript types vanish at
 * runtime; a shape keeps them, so stored, imported and updated values can be
 * checked field by field instead of trusted.
 *
 * Shapes made only of data (strings, arrays, objects...) pass values through
 * untouched. Shapes containing models build model instances from plain data
 * on the way in (ensure) and turn them back into plain data on the way out
 * (dump), the way pydantic's Model(**data) and model_dump() do.
 */
class Shape<Value, Data = Value, Input = Value> {
  public readonly kind: ShapeKind;
  /** True when values are plain, cloneable data that pass through untouched. */
  public readonly plain: boolean;
  private readonly description: string;
  private readonly parser: Parser;
  private readonly dumper: Dumper;
  // Filled in for this field when an object is missing it; see withDefault().
  private readonly fallback: { readonly value: unknown } | null;

  private static readonly UNCHANGED: Dumper = (value) => value;
  private static readonly modelShapes = new WeakMap<object, AnyShape>();

  private constructor(
    kind: ShapeKind,
    description: string,
    plain: boolean,
    parser: Parser,
    dumper: Dumper,
    fallback: { readonly value: unknown } | null = null,
  ) {
    this.kind = kind;
    this.description = description;
    this.plain = plain;
    this.parser = parser;
    this.dumper = dumper;
    this.fallback = fallback;
    Object.freeze(this);
  }

  // Public methods

  /** Whether ensure() would succeed. */
  public accepts(
    this: Shape<Value, Data, Input>,
    value: unknown,
  ): value is Input {
    Shape.requireShape(this, "accepts");
    return this.parser(value, "").ok === true;
  }

  /**
   * Returns the value as this shape's runtime type, or throws a TypeError
   * naming the bad field. Model fields given as plain data come back as
   * model instances; everything else comes back as the same reference.
   */
  public ensure(
    this: Shape<Value, Data, Input>,
    value: unknown,
    name: string,
  ): Value {
    Shape.requireShape(this, "ensure");
    const parsed = this.parser(value, name);
    if (parsed.ok === false) {
      throw new TypeError(`[Aspen] Type error on ${parsed.problem}`);
    }
    return parsed.value as Value;
  }

  /**
   * This shape, with a value to use when an object is missing the field.
   * It's how a field gets added without wiping stored data: values saved
   * before the field existed load with the default filled in. Constructors
   * still take every field.
   *
   *   Shape.object({ name: Shape.string(), nickname: Shape.string().withDefault("") })
   */
  public withDefault(
    this: Shape<Value, Data, Input>,
    value: Value,
  ): Shape<Value, Data, Input> {
    Shape.requireShape(this, "withDefault");
    return new Shape<Value, Data, Input>(
      this.kind,
      `${this.description} = ${JSON.stringify(this.dumper(value))}`,
      this.plain,
      this.parser,
      this.dumper,
      { value: this.ensure(value, "withDefault() value") },
    );
  }

  /** Plain data for storage or JSON: every model inside becomes its dump(). */
  public dump(this: Shape<Value, Data, Input>, value: Value): Data {
    Shape.requireShape(this, "dump");
    return this.dumper(value) as Data;
  }

  public describe(this: Shape<Value, Data, Input>): string {
    Shape.requireShape(this, "describe");
    return this.description;
  }

  // Public static methods

  public static string(): Shape<string> {
    return new Shape<string>(
      "string",
      "string",
      true,
      Shape.typeofParser("string"),
      Shape.UNCHANGED,
    );
  }

  /** Finite numbers only: NaN and Infinity can't survive a JSON export. */
  public static number(): Shape<number> {
    function parseNumber(value: unknown, path: string): Parsed {
      if (typeof value === "number" && Number.isFinite(value) === true) {
        return { ok: true, value };
      }
      return Shape.mismatch(path, "finite number", value);
    }
    return new Shape<number>(
      "number",
      "number",
      true,
      parseNumber,
      Shape.UNCHANGED,
    );
  }

  public static boolean(): Shape<boolean> {
    return new Shape<boolean>(
      "boolean",
      "boolean",
      true,
      Shape.typeofParser("boolean"),
      Shape.UNCHANGED,
    );
  }

  public static enum<Members extends EnumMembers>(
    enumeration: Enum<Members>,
  ): Shape<Members[keyof Members]> {
    const description = enumeration.values
      .map((value) => JSON.stringify(value))
      .join(" | ");
    function parseEnum(value: unknown, path: string): Parsed {
      if (enumeration.has(value) === true) return { ok: true, value };
      return Shape.mismatch(path, description, value);
    }
    return new Shape<Members[keyof Members]>(
      "enum",
      description,
      true,
      parseEnum,
      Shape.UNCHANGED,
    );
  }

  public static array<Item, ItemData, ItemInput>(
    item: Shape<Item, ItemData, ItemInput>,
  ): Shape<readonly Item[], readonly ItemData[], readonly ItemInput[]> {
    Shape.requireShape(item, "array");
    let description = `${item.description}[]`;
    if (item.description.includes(" | ") === true) {
      description = `(${item.description})[]`;
    }
    function parseArray(value: unknown, path: string): Parsed {
      if (Array.isArray(value) === false) {
        return Shape.mismatch(path, description, value);
      }
      const built: unknown[] = [];
      let changed = false;
      for (let index = 0; index < value.length; index++) {
        const parsed = item.parser(value[index], `${path}[${index}]`);
        if (parsed.ok === false) return parsed;
        if (parsed.value !== value[index]) changed = true;
        built.push(parsed.value);
      }
      if (changed === false) return { ok: true, value };
      return { ok: true, value: built };
    }
    let dumpArray = Shape.UNCHANGED;
    if (item.plain === false) {
      dumpArray = (value) => (value as unknown[]).map(item.dumper);
    }
    return new Shape<
      readonly Item[],
      readonly ItemData[],
      readonly ItemInput[]
    >("array", description, item.plain, parseArray, dumpArray);
  }

  /**
   * An exact plain object: every listed field must be present and fit its
   * shape, and any field not listed is rejected, so typos and stale stored
   * fields surface instead of riding along.
   */
  public static object<Fields extends ShapeFields>(
    fields: Fields,
  ): Shape<FieldValues<Fields>, FieldData<Fields>, FieldInputs<Fields>> {
    const names = Object.keys(fields);
    let plain = true;
    for (const name of names) {
      Shape.requireShape(fields[name], "object");
      if ((fields[name] as AnyShape).plain === false) plain = false;
    }
    const description = `{ ${names.join(", ")} }`;
    function parseObject(value: unknown, path: string): Parsed {
      if (Shape.isPlainObject(value) === false) {
        return Shape.mismatch(path, description, value);
      }
      const built: Record<string, unknown> = {};
      let changed = false;
      for (const name of names) {
        const fieldPath = Shape.join(path, name);
        const field = fields[name] as AnyShape;
        if (Object.hasOwn(value, name) === false) {
          if (field.fallback === null) {
            return {
              ok: false,
              problem: `"${fieldPath}": expected ${field.description}, but the field is missing`,
            };
          }
          // Each object gets its own copy of a plain default.
          let filled = field.fallback.value;
          if (field.plain === true) {
            filled = structuredClone(filled);
          }
          built[name] = filled;
          changed = true;
          continue;
        }
        const parsed = field.parser(value[name], fieldPath);
        if (parsed.ok === false) return parsed;
        if (parsed.value !== value[name]) changed = true;
        built[name] = parsed.value;
      }
      for (const name of Object.keys(value)) {
        if (Object.hasOwn(fields, name) === false) {
          return {
            ok: false,
            problem: `"${Shape.join(path, name)}": unexpected field; ${description} doesn't list it`,
          };
        }
      }
      if (changed === false) return { ok: true, value };
      return { ok: true, value: built };
    }
    let dumpObject = Shape.UNCHANGED;
    if (plain === false) {
      dumpObject = (value) => Shape.dumpFields(fields, value);
    }
    return new Shape<
      FieldValues<Fields>,
      FieldData<Fields>,
      FieldInputs<Fields>
    >("object", description, plain, parseObject, dumpObject);
  }

  /** A plain object used as a map: any string keys, every value one shape. */
  public static record<Entry, EntryData, EntryInput>(
    entry: Shape<Entry, EntryData, EntryInput>,
  ): Shape<
    Readonly<Record<string, Entry>>,
    Readonly<Record<string, EntryData>>,
    Readonly<Record<string, EntryInput>>
  > {
    Shape.requireShape(entry, "record");
    const description = `Record<string, ${entry.description}>`;
    function parseRecord(value: unknown, path: string): Parsed {
      if (Shape.isPlainObject(value) === false) {
        return Shape.mismatch(path, description, value);
      }
      const built: Record<string, unknown> = {};
      let changed = false;
      for (const name of Object.keys(value)) {
        const parsed = entry.parser(value[name], Shape.join(path, name));
        if (parsed.ok === false) return parsed;
        if (parsed.value !== value[name]) changed = true;
        built[name] = parsed.value;
      }
      if (changed === false) return { ok: true, value };
      return { ok: true, value: built };
    }
    let dumpRecord = Shape.UNCHANGED;
    if (entry.plain === false) {
      dumpRecord = (value) => {
        const dumped: Record<string, unknown> = {};
        for (const [name, nested] of Object.entries(value as object)) {
          dumped[name] = entry.dumper(nested);
        }
        return dumped;
      };
    }
    return new Shape<
      Readonly<Record<string, Entry>>,
      Readonly<Record<string, EntryData>>,
      Readonly<Record<string, EntryInput>>
    >("record", description, entry.plain, parseRecord, dumpRecord);
  }

  /** Exactly this one value: Shape.literal("draft"). */
  public static literal<const Literal extends string | number | boolean>(
    literal: Literal,
  ): Shape<Literal> {
    if (
      typeof literal !== "string" &&
      typeof literal !== "number" &&
      typeof literal !== "boolean"
    ) {
      throw new Error(
        "[Aspen] Shape.literal() needs a string, number or boolean",
      );
    }
    const description = JSON.stringify(literal);
    function parseLiteral(value: unknown, path: string): Parsed {
      if (value === literal) return { ok: true, value };
      return Shape.mismatch(path, description, value);
    }
    return new Shape<Literal>(
      "literal",
      description,
      true,
      parseLiteral,
      Shape.UNCHANGED,
    );
  }

  /**
   * A tagged union of exact objects: the `tag` field names the member, and
   * each member lists only its own fields (the union owns the tag).
   *
   *   Shape.union("type", {
   *     text: { text: Shape.string() },
   *     image: { url: Shape.string(), alt: Shape.string() },
   *   })
   *   // { type: "text"; text: string } | { type: "image"; url: string; alt: string }
   *
   * The tag picks the member to check, so errors name the right one.
   */
  public static union<
    const Tag extends string,
    const Members extends UnionMembers,
  >(
    tag: Tag,
    members: Members,
  ): Shape<
    UnionOf<Tag, Members, "value">,
    UnionOf<Tag, Members, "data">,
    UnionOf<Tag, Members, "input">
  > {
    if (typeof tag !== "string" || tag === "") {
      throw new Error("[Aspen] Shape.union() needs a tag field name");
    }
    if (Shape.isPlainObject(members) === false) {
      throw new Error(
        "[Aspen] Shape.union() needs members: { name: { field: Shape } }",
      );
    }
    const names = Object.keys(members);
    if (names.length === 0) {
      throw new Error("[Aspen] Shape.union() needs at least one member");
    }
    const objects = new Map<string, AnyShape>();
    let plain = true;
    for (const name of names) {
      const fields = members[name] as ShapeFields;
      if (Object.hasOwn(fields, tag) === true) {
        throw new Error(
          `[Aspen] Union member "${name}" declares "${tag}" itself; the union adds the tag, so list only the member's own fields`,
        );
      }
      const object = Shape.object(fields) as AnyShape;
      if (object.plain === false) plain = false;
      objects.set(name, object);
    }
    const tags = names.map((name) => JSON.stringify(name)).join(" | ");
    const description = `union of ${tag}: ${tags}`;

    function parseUnion(value: unknown, path: string): Parsed {
      if (Shape.isPlainObject(value) === false) {
        return Shape.mismatch(path, description, value);
      }
      const tagPath = Shape.join(path, tag);
      if (Object.hasOwn(value, tag) === false) {
        return {
          ok: false,
          problem: `"${tagPath}": expected ${tags}, but the field is missing`,
        };
      }
      const member = objects.get(String(value[tag]));
      if (typeof value[tag] !== "string" || member === undefined) {
        return Shape.mismatch(tagPath, tags, value[tag]);
      }
      // The member checks everything but the tag, which the union owns.
      const rest: Record<string, unknown> = { ...value };
      delete rest[tag];
      const parsed = member.parser(rest, path);
      if (parsed.ok === false) return parsed;
      if (parsed.value === rest) return { ok: true, value };
      return {
        ok: true,
        value: { [tag]: value[tag], ...(parsed.value as object) },
      };
    }

    let dumpUnion = Shape.UNCHANGED;
    if (plain === false) {
      dumpUnion = (value) => {
        const record = value as Record<string, unknown>;
        const rest: Record<string, unknown> = { ...record };
        delete rest[tag];
        return {
          [tag]: record[tag],
          ...((objects.get(String(record[tag])) as AnyShape).dumper(
            rest,
          ) as object),
        };
      };
    }
    return new Shape<
      UnionOf<Tag, Members, "value">,
      UnionOf<Tag, Members, "data">,
      UnionOf<Tag, Members, "input">
    >("union", description, plain, parseUnion, dumpUnion);
  }

  public static nullable<Inner, InnerData, InnerInput>(
    inner: Shape<Inner, InnerData, InnerInput>,
  ): Shape<Inner | null, InnerData | null, InnerInput | null> {
    Shape.requireShape(inner, "nullable");
    function parseNullable(value: unknown, path: string): Parsed {
      if (value === null) return { ok: true, value };
      return inner.parser(value, path);
    }
    let dumpNullable = Shape.UNCHANGED;
    if (inner.plain === false) {
      dumpNullable = (value) => {
        if (value === null) return null;
        return inner.dumper(value);
      };
    }
    return new Shape<Inner | null, InnerData | null, InnerInput | null>(
      "nullable",
      `${inner.description} | null`,
      inner.plain,
      parseNullable,
      dumpNullable,
    );
  }

  /**
   * Anything built by a class (File, Blob, Date). Persistent leaves can hold
   * only what structuredClone keeps; for your own classes, use a Model.
   */
  public static instance<Instance>(
    type: InstanceClass<Instance>,
  ): Shape<Instance> {
    if (typeof type !== "function") {
      throw new Error("[Aspen] Shape.instance() needs a class, such as File");
    }
    function parseInstance(value: unknown, path: string): Parsed {
      if (value instanceof type) return { ok: true, value };
      return Shape.mismatch(path, type.name, value);
    }
    return new Shape<Instance>(
      "instance",
      type.name,
      false,
      parseInstance,
      Shape.UNCHANGED,
    );
  }

  /**
   * A model instance (see Model.of). Accepts an instance as-is, or plain data,
   * which it checks field by field and builds into an instance.
   */
  public static model<Instance, Fields extends ShapeFields>(
    model: ShapeableModel<Instance, Fields>,
  ): Shape<Instance, FieldData<Fields>, Instance | FieldInputs<Fields>> {
    if (typeof model !== "function" || typeof model.fields !== "function") {
      throw new Error(
        "[Aspen] Shape.model() needs a model class: class Point extends Model.of({ ... }) {}",
      );
    }
    const cached = Shape.modelShapes.get(model);
    if (cached !== undefined) {
      return cached as Shape<
        Instance,
        FieldData<Fields>,
        Instance | FieldInputs<Fields>
      >;
    }
    const fields = Shape.object(model.fields());
    const build = model as unknown as new (data: unknown) => Instance;
    function parseModel(value: unknown, path: string): Parsed {
      if (value instanceof model) return { ok: true, value };
      const parsed = fields.parser(value, path);
      if (parsed.ok === false) {
        if (Shape.isPlainObject(value) === false) {
          return Shape.mismatch(path, model.name, value);
        }
        return parsed;
      }
      return { ok: true, value: new build(parsed.value) };
    }
    function dumpModel(value: unknown): unknown {
      return Shape.dumpFields(model.fields(), value);
    }
    const shape = new Shape<
      Instance,
      FieldData<Fields>,
      Instance | FieldInputs<Fields>
    >("model", model.name, false, parseModel, dumpModel);
    Shape.modelShapes.set(model, shape);
    return shape;
  }

  /** Plain data for each field of a model or object, dumping nested models. */
  public static dumpFields(
    fields: ShapeFields,
    value: unknown,
  ): Record<string, unknown> {
    const dumped: Record<string, unknown> = {};
    for (const [name, field] of Object.entries(fields)) {
      dumped[name] = field.dumper((value as Record<string, unknown>)[name]);
    }
    return dumped;
  }

  /**
   * Whether two values hold the same data: arrays and plain objects compare
   * field by field; instances of one class that serialize themselves
   * (models, Dates) compare by their toJSON(); anything else by identity.
   */
  public static sameData(left: unknown, right: unknown): boolean {
    if (Object.is(left, right) === true) return true;
    if (Array.isArray(left) === true) {
      if (Array.isArray(right) === false) return false;
      const leftItems = left as unknown[];
      const rightItems = right as unknown[];
      if (leftItems.length !== rightItems.length) return false;
      for (let index = 0; index < leftItems.length; index++) {
        if (Shape.sameData(leftItems[index], rightItems[index]) === false) {
          return false;
        }
      }
      return true;
    }
    if (
      Shape.isPlainObject(left) === false ||
      Shape.isPlainObject(right) === false
    ) {
      if (typeof left !== "object" || left === null) return false;
      if (typeof right !== "object" || right === null) return false;
      if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) {
        return false;
      }
      const serialize = (left as Record<string, unknown>)["toJSON"];
      if (typeof serialize !== "function") return false;
      return Shape.sameData(serialize.call(left), serialize.call(right));
    }
    const names = Object.keys(left);
    if (names.length !== Object.keys(right).length) return false;
    for (const name of names) {
      if (Object.hasOwn(right, name) === false) return false;
      if (Shape.sameData(left[name], right[name]) === false) return false;
    }
    return true;
  }

  /** A plain `{}` object: not null, an array, a class instance or null-prototype. */
  public static isPlainObject(
    value: unknown,
  ): value is Record<string, unknown> {
    if (typeof value !== "object") return false;
    if (value === null) return false;
    return Object.getPrototypeOf(value) === Object.prototype;
  }

  // Private static methods

  private static typeofParser(expected: "string" | "boolean"): Parser {
    function parseTypeof(value: unknown, path: string): Parsed {
      if (typeof value === expected) return { ok: true, value };
      return Shape.mismatch(path, expected, value);
    }
    return parseTypeof;
  }

  private static mismatch(
    path: string,
    expected: string,
    value: unknown,
  ): Parsed {
    let received: string = typeof value;
    if (value === null) {
      received = "null";
    } else if (typeof value === "string") {
      let shown = value;
      if (value.length > 40) {
        shown = `${value.slice(0, 40)}…`;
      }
      received = `string ${JSON.stringify(shown)}`;
    } else if (typeof value === "number" || typeof value === "boolean") {
      received = `${typeof value} ${String(value)}`;
    } else if (Array.isArray(value) === true) {
      received = "Array";
    } else if (typeof value === "object") {
      const prototype: unknown = Object.getPrototypeOf(value);
      if (prototype === null) {
        received = "null-prototype object";
      } else if (prototype === Object.prototype) {
        received = "object";
      } else {
        received = Object(value).constructor.name;
      }
    }
    return {
      ok: false,
      problem: `"${path}": expected ${expected}, got ${received}`,
    };
  }

  private static join(path: string, name: string): string {
    if (path === "") return name;
    return `${path}.${name}`;
  }

  private static requireShape(self: unknown, method: string): void {
    if (self instanceof Shape === false) {
      throw new Error(
        `[Aspen] ${method}() needs a Shape. Build one with Shape.string(), Shape.object({ ... }) and friends.`,
      );
    }
  }
}

export type {
  FieldData,
  FieldInputs,
  FieldValues,
  ShapeableModel,
  ShapeData,
  ShapeFields,
  ShapeInput,
  ShapeKind,
  ShapeValue,
};
export { Shape };
