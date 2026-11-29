import type {
  FieldData,
  FieldInputs,
  FieldValues,
  ShapeFields,
} from "./shape.ts";
import { Shape } from "./shape.ts";

type ModelInstance<Fields extends ShapeFields> = Model<Fields> &
  FieldValues<Fields>;

/** What Model.of() returns: extend it, then add getters and methods. */
interface ModelClass<Fields extends ShapeFields> {
  new (data: FieldInputs<Fields>): ModelInstance<Fields>;
  readonly prototype: ModelInstance<Fields>;
  /** The field shapes this model was declared with (pydantic's model_fields). */
  fields(): Fields;
  /** Builds an instance from untrusted data (model_validate), or throws a TypeError naming the field. */
  parse<Self extends abstract new (data: never) => unknown>(
    this: Self,
    value: unknown,
  ): InstanceType<Self>;
}

/**
 * A typed, validated, frozen record that dumps to plain data and rebuilds
 * from it, in the spirit of pydantic's BaseModel.
 *
 *   class Point extends Model.of({ x: Shape.number(), y: Shape.number() }) {
 *     get length(): number { return Math.hypot(this.x, this.y); }
 *   }
 *
 *   const point = new Point({ x: 1, y: 2 }); // Point(**data): checks every field
 *   point.dump();                            // model_dump(): { x: 1, y: 2 }
 *   point.with({ x: 3 });                    // model_copy(update=...): a new Point
 *   Point.parse(JSON.parse(text));           // model_validate(): from unknown data
 *
 * Instances are frozen all the way down, so a subclass adds getters and
 * methods, not instance fields. Nest models with Shape.model(Address); keep
 * them in state with StateLeaf.model(Point, { ... }).
 */
abstract class Model<Fields extends ShapeFields = ShapeFields> {
  private static readonly registry = new WeakMap<object, ShapeFields>();
  private static readonly RESERVED_FIELDS: ReadonlySet<string> = new Set([
    "constructor",
    "dump",
    "toJSON",
    "with",
  ]);

  protected constructor() {
    Model.fieldsFor(new.target);
  }

  // Public methods

  /** Plain data with every nested model dumped too. Safe for storage and JSON. */
  public dump(this: Model<Fields>): FieldData<Fields> {
    Model.requireModel(this, "dump");
    return Shape.dumpFields(
      Model.fieldsFor(this.constructor),
      this,
    ) as FieldData<Fields>;
  }

  /** Lets JSON.stringify(model) write the dumped data. */
  public toJSON(this: Model<Fields>): FieldData<Fields> {
    Model.requireModel(this, "toJSON");
    return this.dump();
  }

  /** A new, validated instance with some fields replaced. */
  public with<Self extends Model<Fields>, Keys extends keyof Fields>(
    this: Self,
    changes: Pick<FieldInputs<Fields>, Keys>,
  ): Self {
    Model.requireModel(this, "with");
    const data: Record<string, unknown> = {};
    for (const name of Object.keys(Model.fieldsFor(this.constructor))) {
      data[name] = (this as unknown as Record<string, unknown>)[name];
    }
    Object.assign(data, changes);
    return new (this.constructor as new (data: unknown) => Self)(data);
  }

  // Public static methods

  public static of<const Fields extends ShapeFields>(
    fields: Fields,
  ): ModelClass<Fields> {
    if (Shape.isPlainObject(fields) === false) {
      throw new Error(
        "[Aspen] Model.of() needs an object of field shapes: Model.of({ name: Shape.string() })",
      );
    }
    for (const name of Object.keys(fields)) {
      if (Model.RESERVED_FIELDS.has(name) === true) {
        throw new Error(
          `[Aspen] Model field "${name}" collides with a Model method`,
        );
      }
    }
    const shape = Shape.object(fields);

    class DeclaredModel extends Model<Fields> {
      public constructor(data: FieldInputs<Fields>) {
        super();
        // ensure() rejects missing and unknown fields, so these entries are
        // exactly the declared fields.
        for (const [name, fieldValue] of Object.entries(
          shape.ensure(data, new.target.name),
        )) {
          Object.defineProperty(this, name, {
            value: Model.freezeCopy(fieldValue),
            enumerable: true,
            configurable: false,
            writable: false,
          });
        }
        // Frozen here, so a subclass instance field (label = "") fails at
        // construction with "object is not extensible": use a getter instead.
        Object.freeze(this);
      }

      public static fields(): Fields {
        return fields;
      }

      public static parse<Self extends abstract new (data: never) => unknown>(
        this: Self,
        value: unknown,
      ): InstanceType<Self> {
        return (
          new // biome-ignore lint/complexity/noThisInStatic: `this` is the subclass parse() was called on (Point.parse builds a Point), not DeclaredModel.
          (this as unknown as new (data: unknown) => InstanceType<Self>)(value)
        );
      }
    }

    Model.registry.set(DeclaredModel, fields);
    return DeclaredModel as unknown as ModelClass<Fields>;
  }

  // Private static methods

  /** The fields of the Model.of() class this constructor descends from. */
  private static fieldsFor(modelClass: unknown): ShapeFields {
    let current: unknown = modelClass;
    while (typeof current === "function") {
      const fields = Model.registry.get(current);
      if (fields !== undefined) return fields;
      current = Object.getPrototypeOf(current);
    }
    throw new Error(
      "[Aspen] A model must extend Model.of({ ... }), not Model itself",
    );
  }

  /** Copies plain arrays and objects and freezes them; models and class instances stay as they are. */
  private static freezeCopy(value: unknown): unknown {
    if (Array.isArray(value) === true) {
      return Object.freeze((value as unknown[]).map(Model.freezeCopy));
    }
    if (Shape.isPlainObject(value) === true) {
      const copy: Record<string, unknown> = {};
      for (const [name, nested] of Object.entries(value)) {
        copy[name] = Model.freezeCopy(nested);
      }
      return Object.freeze(copy);
    }
    return value;
  }

  private static requireModel(self: unknown, method: string): void {
    if (self instanceof Model === false) {
      throw new Error(
        `[Aspen] ${method}() was called without its model as \`this\`. Call it as model.${method}(...) or wrap it in a function.`,
      );
    }
  }
}

export type { ModelClass, ModelInstance };
export { Model };
