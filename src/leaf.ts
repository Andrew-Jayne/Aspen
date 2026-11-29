import type { Enum, EnumMembers } from "./enum.ts";
import type { ShapeableModel, ShapeFields } from "./shape.ts";
import { Shape } from "./shape.ts";
import { IndexedDBBackend } from "./storage.ts";

interface Binding {
  name: string;
  storageKey: string;
  ephemeralStore: Map<string, unknown>;
  onUpdate: readonly (() => void)[];
}

interface StateLeafOptions<ValueType> {
  persistent?: boolean | null;
  default: NoInfer<ValueType>;
  bootMirror?: boolean | null;
  allowed?: readonly NoInfer<ValueType>[] | null;
  aliases?: readonly string[] | null;
  onUpdate?: readonly (() => void)[] | null;
  /**
   * Rescues a stored or imported value that no longer fits the shape (a
   * renamed field, a changed type): gets the old value, returns a new one.
   * The value it gets is frozen, so build a fresh one. If the result still
   * doesn't fit, the leaf resets to its default.
   */
  migrate?: ((old: unknown) => unknown) | null;
}

type LeafShape<ValueType> = Shape<ValueType, unknown, unknown>;

class StateLeaf<ValueType = unknown> {
  private static readonly UNREVIVED: unique symbol = Symbol("unrevived");
  // An open StateLeaf.transaction(): leaves to notify when it ends, and the
  // ephemeral values it replaced, for rollback.
  private static transactionOpen = false;
  private static readonly changedInTransaction = new Set<StateLeaf>();
  private static readonly ephemeralBefore = new Map<StateLeaf, unknown>();

  public readonly shape: LeafShape<ValueType>;
  private readonly persistent: boolean;
  private readonly default: ValueType;
  private readonly bootMirror: boolean;
  private readonly allowed: readonly ValueType[] | null;
  private readonly aliases: readonly string[] | null;
  private readonly onUpdate: readonly (() => void)[] | null;
  private readonly migrate: ((old: unknown) => unknown) | null;
  private binding: Binding | null;
  // Listeners added with listen(), keyed by sync wave and kept in ascending
  // wave order so notify() can walk the map front to back.
  private dynamicCallbacks: Map<number, (() => void)[]> = new Map<
    number,
    (() => void)[]
  >();
  // Storage holds plain data. For shapes with models, the instances rebuilt
  // from it are cached against the stored copy they came from, so reads
  // return the same instance until the next write.
  private revivedFrom: unknown = StateLeaf.UNREVIVED;
  private revived: unknown = null;

  private constructor(
    shape: LeafShape<ValueType>,
    options: StateLeafOptions<ValueType>,
  ) {
    if (shape instanceof Shape === false) {
      throw new Error(
        "[Aspen] A leaf needs a Shape, such as Shape.string() or Shape.object({ ... })",
      );
    }
    if (options.persistent === false) {
      this.persistent = false;
    } else {
      this.persistent = true;
    }

    this.shape = shape;
    this.default = shape.ensure(options.default, "leaf default");

    if (options.bootMirror === true) {
      this.bootMirror = true;
    } else {
      this.bootMirror = false;
    }

    if (options.allowed === undefined || options.allowed === null) {
      this.allowed = null;
    } else {
      this.allowed = options.allowed;
    }

    if (options.aliases === undefined || options.aliases === null) {
      this.aliases = null;
    } else {
      this.aliases = options.aliases;
    }

    if (options.onUpdate === undefined || options.onUpdate === null) {
      this.onUpdate = null;
    } else {
      this.onUpdate = options.onUpdate;
    }

    if (options.migrate === undefined || options.migrate === null) {
      this.migrate = null;
    } else if (typeof options.migrate !== "function") {
      throw new Error("[Aspen] migrate must be a function: (old) => next");
    } else {
      this.migrate = options.migrate;
    }

    this.binding = null;
  }

  // Getters

  public get storageKey(): string {
    return this.bound().storageKey;
  }

  /**
   * Values come back frozen. Persistent ones are shared by every reader, and
   * models are rebuilt from storage once per write. Ephemeral values are the
   * reference last passed to update() (frozen in place when they're plain
   * data, and with plain data for a model field built into its model), so
   * they can hold things storage can't clone (promises, files).
   */
  public get value(): ValueType {
    const binding = this.bound();

    if (this.persistent === true) {
      if (IndexedDBBackend.gateway.hasItem(binding.storageKey) === false) {
        throw new Error(
          `[Aspen] "${binding.name}" is missing from storage. create() seeds every persistent leaf; something removed it afterwards.`,
        );
      }
      const stored = IndexedDBBackend.gateway.getItem(binding.storageKey);
      if (this.shape.plain === true) return stored as ValueType;
      if (stored !== this.revivedFrom) {
        this.revived = this.shape.ensure(stored, binding.name);
        this.revivedFrom = stored;
      }
      return this.revived as ValueType;
    }

    return binding.ephemeralStore.get(binding.name) as ValueType;
  }

  // Public methods

  public bind(
    this: StateLeaf<ValueType>,
    name: string,
    namespace: string,
    ephemeralStore: Map<string, unknown>,
  ): void {
    StateLeaf.requireLeaf(this, "bind");

    if (this.binding !== null) {
      throw new Error(
        `[Aspen] Leaf "${name}" is already bound as "${this.binding.storageKey}". Give each tree its own leaves.`,
      );
    }

    if (this.allowed !== null) {
      for (const entry of this.allowed) {
        this.shape.ensure(entry, `allowed value of ${name}`);
      }
    }

    if (
      this.allowed !== null &&
      this.allowed.includes(this.default) === false
    ) {
      throw new Error(
        `[Aspen] Default value for "${name}" is not in the allowed list`,
      );
    }

    if (this.bootMirror === true && this.persistent === false) {
      throw new Error(
        `[Aspen] bootMirror on "${name}" requires persistent: true`,
      );
    }

    let onUpdate: readonly (() => void)[] = [];
    if (this.onUpdate !== null) {
      const callbacks = this.onUpdate as unknown;
      if (Array.isArray(callbacks) === false) {
        throw new Error(
          `[Aspen] onUpdate for "${name}" must be an array of functions`,
        );
      }
      const seen = new Set<unknown>();
      for (const callback of callbacks as unknown[]) {
        if (typeof callback !== "function") {
          throw new Error(
            `[Aspen] onUpdate for "${name}" contains a non-function. Pass render functions by reference (renderTheme), not their result (renderTheme()).`,
          );
        }
        if (callback.name === "") {
          throw new Error(
            `[Aspen] onUpdate for "${name}" contains an anonymous function. Declare a named render function and reference it by name.`,
          );
        }
        if (callback.length > 0) {
          throw new Error(
            `[Aspen] onUpdate function "${callback.name}" for "${name}" declares parameters. Render functions take no arguments and read state via tree properties.`,
          );
        }
        if (seen.has(callback) === true) {
          throw new Error(
            `[Aspen] onUpdate for "${name}" lists "${callback.name}" more than once`,
          );
        }
        seen.add(callback);
      }
      onUpdate = Object.freeze([...callbacks]) as readonly (() => void)[];
    }

    this.binding = {
      name,
      storageKey: namespace + name,
      ephemeralStore,
      onUpdate,
    };

    if (this.persistent === true) {
      // Another tab wrote this key: take the value if it fits, then render.
      IndexedDBBackend.gateway.watch(namespace + name, {
        accepts: (value) => this.accepts(value),
        changed: () => this.notify(),
      });
    }

    if (this.persistent === false) {
      let seeded: unknown = this.default;
      // Models are frozen and class instances can't be cloned, so only
      // plain data gets a private copy.
      if (
        this.shape.plain === true &&
        typeof seeded === "object" &&
        seeded !== null
      ) {
        seeded = IndexedDBBackend.freeze(structuredClone(seeded));
      }
      ephemeralStore.set(name, seeded);
    }
  }

  public update(this: StateLeaf<ValueType>, value: ValueType): Promise<void> {
    StateLeaf.requireLeaf(this, "update");
    const binding = this.bound();

    const parsed = this.ensure(value);

    // Writing the same data again would only re-render; skip it. Call
    // notify() to re-render on purpose.
    let current: unknown = binding.ephemeralStore.get(binding.name);
    if (this.persistent === true) {
      current = IndexedDBBackend.gateway.getItem(binding.storageKey);
    } else {
      current = this.shape.dump(current as ValueType);
    }
    if (Shape.sameData(this.shape.dump(parsed), current) === true) {
      return Promise.resolve();
    }

    if (this.persistent === false) {
      if (
        StateLeaf.transactionOpen === true &&
        StateLeaf.ephemeralBefore.has(this) === false
      ) {
        StateLeaf.ephemeralBefore.set(this, this.value);
      }
      let kept: unknown = parsed;
      if (this.shape.plain === true) {
        kept = IndexedDBBackend.freeze(parsed);
      }
      binding.ephemeralStore.set(binding.name, kept);
      this.changed();
      return Promise.resolve();
    }

    return this.afterWrite(
      current,
      IndexedDBBackend.gateway.setItem(
        binding.storageKey,
        this.shape.dump(parsed),
      ),
      parsed,
    );
  }

  /**
   * An atomic read-modify-write: `change` gets the current value and returns
   * the next one. The leaf shows the result at once; when the write commits,
   * `change` runs again inside the IndexedDB transaction on whatever is
   * stored then (another tab may have written first), and that result is
   * what lands. Two tabs each adding one to a counter both count.
   *
   * `change` must be pure and synchronous: it can run more than once.
   */
  public modify(
    this: StateLeaf<ValueType>,
    change: (current: ValueType) => ValueType,
  ): Promise<void> {
    StateLeaf.requireLeaf(this, "modify");
    if (typeof change !== "function") {
      throw new Error(
        "[Aspen] modify() needs a function: modify((current) => next)",
      );
    }
    if (this.persistent === false) {
      return this.update(change(this.value));
    }

    const binding = this.bound();
    const parsed = this.ensure(change(this.value));

    const storage = IndexedDBBackend.gateway;
    const recompute = (stored: unknown): unknown => {
      return this.shape.dump(
        this.ensure(change(this.shape.ensure(stored, binding.name))),
      );
    };
    // Arguments run left to right: the value before, then the write.
    return this.afterWrite(
      storage.getItem(binding.storageKey),
      storage.modifyItem(
        binding.storageKey,
        this.shape.dump(parsed),
        recompute,
      ),
      parsed,
    );
  }

  public toggle(this: StateLeaf<boolean>): Promise<void> {
    StateLeaf.requireLeaf(this, "toggle");
    if (this.shape.kind !== "boolean") {
      throw new Error(
        `[Aspen] toggle() on "${this.storageKey}" requires a boolean leaf, got ${this.shape.describe()}`,
      );
    }
    return this.update(this.value === false);
  }

  public listen(
    this: StateLeaf<ValueType>,
    callback: () => void,
    syncWave: number | null = null,
  ): (() => void) & Disposable {
    StateLeaf.requireLeaf(this, "listen");
    let resolvedWave = 0;
    if (syncWave !== null) {
      resolvedWave = syncWave;
    }
    if (typeof callback !== "function") {
      throw new Error("[Aspen] listen callback must be a named function.");
    }
    if (callback.name === "") {
      throw new Error("[Aspen] listen callback must be a named function.");
    }
    if (callback.length > 0) {
      throw new Error(
        `[Aspen] listen callback "${callback.name}" declares parameters. Render functions take no arguments and read state via tree properties.`,
      );
    }
    if (
      Number.isInteger(resolvedWave) === false ||
      resolvedWave < 0 ||
      resolvedWave > 255
    ) {
      throw new Error(`[Aspen] syncWave must be 0-255, got ${resolvedWave}`);
    }
    const existing = this.dynamicCallbacks.get(resolvedWave);
    if (existing !== undefined) {
      existing.push(callback);
    } else {
      const sorted = new Map<number, (() => void)[]>();
      for (const waveIndex of [
        ...this.dynamicCallbacks.keys(),
        resolvedWave,
      ].sort((waveA, waveB) => waveA - waveB)) {
        if (waveIndex === resolvedWave) {
          sorted.set(waveIndex, [callback]);
        } else {
          sorted.set(
            waveIndex,
            this.dynamicCallbacks.get(waveIndex) as (() => void)[],
          );
        }
      }
      this.dynamicCallbacks = sorted;
    }
    const unlisten = (): void => {
      const list = this.dynamicCallbacks.get(resolvedWave);
      if (list === undefined) return;
      const idx = list.indexOf(callback);
      if (idx !== -1) list.splice(idx, 1);
    };
    unlisten[Symbol.dispose] = unlisten;
    return unlisten;
  }

  public notify(this: StateLeaf<ValueType>): void {
    StateLeaf.requireLeaf(this, "notify");
    for (const fn of this.bound().onUpdate) {
      fn();
    }
    for (const [, callbacks] of this.dynamicCallbacks) {
      for (const fn of [...callbacks]) {
        fn();
      }
    }
  }

  /** Whether update() would take this value (plain data for a model field counts). */
  public accepts(this: StateLeaf<ValueType>, value: unknown): boolean {
    StateLeaf.requireLeaf(this, "accepts");
    if (this.shape.accepts(value) === false) return false;
    return this.disallowed(value) === null;
  }

  /**
   * The value, passed through the leaf's migrate() when it doesn't fit as it
   * is. Returns it unchanged when it already fits, when there's no migrate,
   * or when migrate throws (which is logged).
   */
  public upgrade(this: StateLeaf<ValueType>, value: unknown): unknown {
    StateLeaf.requireLeaf(this, "upgrade");
    if (this.migrate === null) return value;
    if (this.accepts(value) === true) return value;
    try {
      return this.migrate(value);
    } catch (error) {
      console.warn(
        `[Aspen] migrate() for "${this.bound().name}" threw; keeping the value as it was`,
        error,
      );
      return value;
    }
  }

  /**
   * Returns the value as this leaf holds it (plain data for a model field
   * built into its model), or throws a TypeError naming the bad field or the
   * disallowed value. A value that doesn't fit is a bug, so it throws.
   */
  public ensure(this: StateLeaf<ValueType>, value: unknown): ValueType {
    StateLeaf.requireLeaf(this, "ensure");
    const parsed = this.shape.ensure(value, this.bound().name);
    const disallowed = this.disallowed(parsed);
    if (disallowed !== null) {
      throw new TypeError(disallowed);
    }
    return parsed;
  }

  public async prepareStorage(this: StateLeaf<ValueType>): Promise<void> {
    StateLeaf.requireLeaf(this, "prepareStorage");
    const binding = this.bound();
    const storage = IndexedDBBackend.gateway;
    const storageKey = binding.storageKey;
    const writes: Promise<void>[] = [];

    if (this.persistent === false) {
      if (storage.hasItem(storageKey) === true) {
        writes.push(storage.removeItem(storageKey));
      }
      localStorage.removeItem(storageKey);
      await Promise.all(writes);
      return;
    }

    if (this.aliases !== null) {
      for (const alias of this.aliases) {
        if (storage.hasItem(alias) === false) continue;
        if (storage.hasItem(storageKey) === false) {
          writes.push(storage.setItem(storageKey, storage.getItem(alias)));
          console.info(`[Aspen] Migrated "${alias}" → "${storageKey}"`);
        }
        writes.push(storage.removeItem(alias));
        localStorage.removeItem(alias);
      }
    }

    if (storage.hasItem(storageKey) === false) {
      writes.push(storage.setItem(storageKey, this.shape.dump(this.default)));
      console.info(
        `[Aspen] Restored default for missing leaf: ${binding.name}`,
      );
    } else if (this.accepts(storage.getItem(storageKey)) === false) {
      const stored = storage.getItem(storageKey);
      const upgraded = this.upgrade(stored);
      if (upgraded !== stored && this.accepts(upgraded) === true) {
        writes.push(
          storage.setItem(storageKey, this.shape.dump(this.ensure(upgraded))),
        );
        console.info(`[Aspen] Migrated stored value for "${binding.name}"`);
      } else {
        // Logged in full, so the old value can still be recovered.
        console.warn(
          `[Aspen] Stored value for "${binding.name}" no longer fits its shape; resetting to default. The discarded value:`,
          stored,
        );
        writes.push(storage.setItem(storageKey, this.shape.dump(this.default)));
      }
    }

    await Promise.all(writes);

    if (this.bootMirror === true) {
      localStorage.setItem(
        storageKey,
        StateLeaf.encodeMirror(storage.getItem(storageKey)),
      );
    } else {
      localStorage.removeItem(storageKey);
    }
  }

  // Public static methods

  public static boolean(
    options: StateLeafOptions<boolean>,
  ): StateLeaf<boolean> {
    return new StateLeaf(Shape.boolean(), options);
  }

  public static string(options: StateLeafOptions<string>): StateLeaf<string> {
    return new StateLeaf(Shape.string(), options);
  }

  public static number(options: StateLeafOptions<number>): StateLeaf<number> {
    return new StateLeaf(Shape.number(), options);
  }

  public static enum<Members extends EnumMembers>(
    enumeration: Enum<Members>,
    options: StateLeafOptions<Members[keyof Members]>,
  ): StateLeaf<Members[keyof Members]> {
    return new StateLeaf(Shape.enum(enumeration), options);
  }

  public static array<Item>(
    item: LeafShape<Item>,
    options: StateLeafOptions<readonly Item[]>,
  ): StateLeaf<readonly Item[]> {
    return new StateLeaf(Shape.array(item), options);
  }

  public static object<ValueType extends object>(
    shape: LeafShape<ValueType>,
    options: StateLeafOptions<ValueType>,
  ): StateLeaf<ValueType> {
    if (shape instanceof Shape === false || shape.kind !== "object") {
      throw new Error(
        "[Aspen] StateLeaf.object() needs a Shape.object({ ... }). Use StateLeaf.shaped() for other shapes.",
      );
    }
    return new StateLeaf(shape, options);
  }

  /**
   * A leaf holding a model instance. Storage keeps its dump(); reads rebuild
   * it, so the leaf always hands out a real, frozen instance.
   */
  public static model<Instance, Fields extends ShapeFields>(
    model: ShapeableModel<Instance, Fields>,
    options: StateLeafOptions<Instance>,
  ): StateLeaf<Instance> {
    return new StateLeaf(Shape.model(model), options);
  }

  /**
   * Runs `work` as one transaction. Every update() and modify() inside it
   * commits in a single IndexedDB transaction, listeners run once at the
   * end, and if `work` throws, nothing is written, every leaf it touched
   * goes back to its earlier value, and the error is rethrown.
   *
   * `work` must be synchronous. A transaction started inside another joins
   * it. Resolves once the writes commit.
   */
  public static transaction(work: () => void): Promise<void> {
    if (typeof work !== "function") {
      throw new Error("[Aspen] transaction() needs a function");
    }
    if (StateLeaf.transactionOpen === true) {
      StateLeaf.requireSynchronous(work());
      return Promise.resolve();
    }

    const storage = IndexedDBBackend.gateway;
    storage.beginTransaction();
    StateLeaf.transactionOpen = true;
    try {
      StateLeaf.requireSynchronous(work());
    } catch (error) {
      storage.rollbackTransaction();
      for (const [leaf, value] of StateLeaf.endTransaction().replaced) {
        const binding = leaf.bound();
        binding.ephemeralStore.set(binding.name, value);
      }
      throw error;
    }
    try {
      return storage.commitTransaction();
    } finally {
      // Listeners run after the transaction is closed, so they can write.
      for (const leaf of StateLeaf.endTransaction().changed) {
        leaf.notify();
      }
    }
  }

  /** A leaf of any shape: Shape.nullable(...), Shape.record(...), Shape.instance(...). */
  public static shaped<ValueType>(
    shape: LeafShape<ValueType>,
    options: StateLeafOptions<ValueType>,
  ): StateLeaf<ValueType> {
    return new StateLeaf(shape, options);
  }

  // Private methods

  /** Notifies now, or when the open transaction ends. */
  private changed(this: StateLeaf<ValueType>): void {
    if (StateLeaf.transactionOpen === true) {
      StateLeaf.changedInTransaction.add(this);
      return;
    }
    this.notify();
  }

  /**
   * Bookkeeping after a persistent write is staged: remembers the instance
   * for reads, notifies if the cached data changed, and once the write lands
   * mirrors the committed value, so a failed or rolled-back write can't
   * leave first paint showing a value the store never kept.
   */
  private afterWrite(
    this: StateLeaf<ValueType>,
    before: unknown,
    pending: Promise<void>,
    parsed: ValueType,
  ): Promise<void> {
    const storageKey = this.bound().storageKey;
    this.revivedFrom = IndexedDBBackend.gateway.getItem(storageKey);
    this.revived = parsed;
    if (Shape.sameData(before, this.revivedFrom) === false) {
      this.changed();
    }
    if (this.bootMirror === false) return pending;
    return pending.then(() => {
      localStorage.setItem(
        storageKey,
        StateLeaf.encodeMirror(
          IndexedDBBackend.gateway.getCommitted(storageKey),
        ),
      );
    });
  }

  /** Why a value that fits the shape is still outside `allowed`; null if it isn't. */
  private disallowed(
    this: StateLeaf<ValueType>,
    value: unknown,
  ): string | null {
    if (this.allowed === null) return null;
    if ((this.allowed as readonly unknown[]).includes(value) === true) {
      return null;
    }
    return `[Aspen] Value ${JSON.stringify(value)} is not allowed for "${this.bound().name}". Allowed: ${JSON.stringify(this.allowed)}`;
  }

  private bound(this: StateLeaf<ValueType>): Binding {
    if (this.binding === null) {
      throw new Error(
        "[Aspen] Leaf is not bound to a tree. Build the tree with create().",
      );
    }
    return this.binding;
  }

  // Private static methods

  /** Closes the transaction and hands back what it touched. */
  private static endTransaction(): {
    readonly changed: StateLeaf[];
    readonly replaced: [StateLeaf, unknown][];
  } {
    StateLeaf.transactionOpen = false;
    try {
      return {
        changed: [...StateLeaf.changedInTransaction],
        replaced: [...StateLeaf.ephemeralBefore],
      };
    } finally {
      StateLeaf.changedInTransaction.clear();
      StateLeaf.ephemeralBefore.clear();
    }
  }

  private static requireSynchronous(result: unknown): void {
    if (result instanceof Promise) {
      throw new Error(
        "[Aspen] transaction() work must be synchronous: do the awaiting first, then write inside the transaction",
      );
    }
  }

  private static requireLeaf(self: unknown, method: string): void {
    if (self instanceof StateLeaf === false) {
      throw new Error(
        `[Aspen] ${method}() was called without its leaf as \`this\`. Call it as leaf.${method}(...) or wrap it in a function.`,
      );
    }
  }

  private static encodeMirror(value: unknown): string {
    if (typeof value === "string") return value;
    return JSON.stringify(value);
  }
}

export type { StateLeafOptions };
export { StateLeaf };
