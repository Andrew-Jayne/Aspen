import { Shape } from "./shape.ts";

/** A leaf's say over its key when the stored value changes under it. */
interface RemoteWatcher {
  /** Whether a value another tab wrote fits this leaf. */
  accepts(value: unknown): boolean;
  /** The cached value changed without this leaf writing it: re-render. */
  changed(): void;
}

/** Recomputes a modify() from the value stored when its transaction runs; throws if the result doesn't fit. */
type Recompute = (stored: unknown) => unknown;

type BufferedWrite =
  | {
      readonly kind: "put";
      readonly key: string;
      readonly value: unknown;
      readonly done: PromiseWithResolvers<void>;
    }
  | {
      readonly kind: "delete";
      readonly key: string;
      readonly done: PromiseWithResolvers<void>;
    }
  | {
      readonly kind: "modify";
      readonly key: string;
      readonly recompute: Recompute;
      readonly done: PromiseWithResolvers<void>;
    };

interface CachedEntry {
  readonly present: boolean;
  readonly value: unknown;
}

/** A synchronous transaction in progress: where its writes start, and what they replaced. */
interface OpenTransaction {
  readonly bufferStart: number;
  readonly cacheBefore: Map<string, CachedEntry>;
}

class RequestSettler<Result> {
  readonly promise: Promise<Result>;
  private readonly request: IDBRequest<Result>;
  private readonly resolve: (value: Result) => void;
  private readonly reject: (reason: unknown) => void;

  private constructor(request: IDBRequest<Result>) {
    const { promise, resolve, reject } = Promise.withResolvers<Result>();
    this.promise = promise;
    this.resolve = resolve;
    this.reject = reject;
    this.request = request;
    request.onsuccess = this.settleSuccess.bind(this);
    request.onerror = this.settleError.bind(this);
  }

  // Public static methods

  public static settle<Result>(request: IDBRequest<Result>): Promise<Result> {
    return new RequestSettler(request).promise;
  }

  // Private methods

  private settleSuccess(): void {
    this.resolve(this.request.result);
  }

  private settleError(): void {
    this.reject(this.request.error);
  }
}

/**
 * The one IndexedDB connection, run like a small SQL store:
 *
 * - Reads come from an in-memory cache, synchronously.
 * - Writes update the cache at once, then wait in a buffer. Everything
 *   written within BATCH_WINDOW_MS commits together in one IndexedDB
 *   transaction, so it lands all-or-nothing.
 * - If a batch fails, every key in it goes back to its last committed value
 *   and its leaves re-render.
 * - modifyItem() recomputes inside the transaction from the stored value, so
 *   a read-modify-write can't lose another tab's write.
 * - After a commit the tab announces the keys; other tabs re-read them.
 */
export class IndexedDBBackend {
  private readonly database: IDBDatabase;
  private readonly cache: Map<string, unknown>;
  // The last value each key is known to hold in IndexedDB, for rollback.
  private readonly committed: Map<string, unknown>;
  private readonly channel: BroadcastChannel | null;
  private readonly watchers: Map<string, RemoteWatcher[]> = new Map();
  // Writes staged or in flight per key. While a key has any, this tab's
  // value is newer than what IndexedDB holds.
  private readonly pendingWrites: Map<string, number> = new Map();
  private buffer: BufferedWrite[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private openTransaction: OpenTransaction | null = null;
  // Set when the database is deleted, upgraded elsewhere or dropped by the
  // browser. From then on the tab runs from memory and saves nothing.
  private connectionLost = false;
  private readonly lostListeners = new Set<() => void>();
  private tail: Promise<void>;
  private readonly flushSoon = (): void => {
    this.flushBuffer();
  };

  /** How long writes gather before committing as one transaction. */
  private static readonly BATCH_WINDOW_MS = 5;
  private static readonly OBJECT_STORE_NAME = "aspen-kv";
  private static readonly DATABASE_NAME = "aspen";
  private static readonly CHANNEL_NAME = "aspen-kv-sync";
  private static connection: Promise<void> | null = null;
  private static instance: IndexedDBBackend | null = null;

  private constructor(database: IDBDatabase, cache: Map<string, unknown>) {
    this.database = database;
    this.cache = cache;
    this.committed = new Map(cache);
    this.tail = Promise.resolve();
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel === "function") {
      channel = new BroadcastChannel(IndexedDBBackend.CHANNEL_NAME);
      channel.onmessage = this.refreshFromOtherTab.bind(this);
    }
    this.channel = channel;
    // Deleting the database (DevTools, "clear site data") or opening a newer
    // version elsewhere asks this connection to close; "close" fires if the
    // browser drops it on its own.
    database.onversionchange = () => {
      this.markConnectionLost();
    };
    database.onclose = () => {
      this.markConnectionLost();
    };
    // A closing or backgrounded tab may never fire the batch timer.
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", this.flushSoon);
      document.addEventListener("visibilitychange", this.flushSoon);
    }
  }

  // Getters

  public get length(): number {
    IndexedDBBackend.requireBackend(this, "length");
    return this.cache.size;
  }

  /** The one open backend. Every read and write in Aspen goes through it. */
  public static get gateway(): IndexedDBBackend {
    if (IndexedDBBackend.instance === null) {
      throw new Error(
        "[Aspen] IndexedDB is not connected. Build trees and groves with await create().",
      );
    }
    return IndexedDBBackend.instance;
  }

  // Public methods

  /** False once the connection is lost: writes then stay in memory only. */
  public get persisting(): boolean {
    IndexedDBBackend.requireBackend(this, "persisting");
    return this.connectionLost === false;
  }

  /** Calls `listener` once if the connection is lost; returns an unsubscribe. */
  public onLost(this: IndexedDBBackend, listener: () => void): () => void {
    IndexedDBBackend.requireBackend(this, "onLost");
    if (typeof listener !== "function") {
      throw new Error("[Aspen] onPersistenceLost() needs a function");
    }
    this.lostListeners.add(listener);
    return () => {
      this.lostListeners.delete(listener);
    };
  }

  public getItem(this: IndexedDBBackend, key: string): unknown {
    IndexedDBBackend.requireBackend(this, "getItem");
    return this.cache.get(key);
  }

  /** The value IndexedDB is known to hold, ignoring writes not yet committed. */
  public getCommitted(this: IndexedDBBackend, key: string): unknown {
    IndexedDBBackend.requireBackend(this, "getCommitted");
    return this.committed.get(key);
  }

  public hasItem(this: IndexedDBBackend, key: string): boolean {
    IndexedDBBackend.requireBackend(this, "hasItem");
    return this.cache.has(key);
  }

  /** Caches the value now; resolves once its batch commits. */
  public setItem(
    this: IndexedDBBackend,
    key: string,
    value: unknown,
  ): Promise<void> {
    IndexedDBBackend.requireBackend(this, "setItem");
    this.rememberForRollback(key);
    const stored = IndexedDBBackend.freeze(structuredClone(value));
    this.cache.set(key, stored);
    return this.stage({
      kind: "put",
      key,
      value: stored,
      done: Promise.withResolvers<void>(),
    });
  }

  public removeItem(this: IndexedDBBackend, key: string): Promise<void> {
    IndexedDBBackend.requireBackend(this, "removeItem");
    this.rememberForRollback(key);
    this.cache.delete(key);
    return this.stage({
      kind: "delete",
      key,
      done: Promise.withResolvers<void>(),
    });
  }

  /**
   * An atomic read-modify-write. The cache takes `optimistic` now; when the
   * batch commits, `recompute` runs on the stored value inside the same
   * IndexedDB transaction and its result is what lands. If that differs
   * from `optimistic` (another tab wrote first), the cache follows it.
   */
  public modifyItem(
    this: IndexedDBBackend,
    key: string,
    optimistic: unknown,
    recompute: Recompute,
  ): Promise<void> {
    IndexedDBBackend.requireBackend(this, "modifyItem");
    this.rememberForRollback(key);
    this.cache.set(key, IndexedDBBackend.freeze(structuredClone(optimistic)));
    return this.stage({
      kind: "modify",
      key,
      recompute,
      done: Promise.withResolvers<void>(),
    });
  }

  public key(this: IndexedDBBackend, index: number): string | null {
    IndexedDBBackend.requireBackend(this, "key");
    const cacheKeys = [...this.cache.keys()];
    if (index >= 0 && index < cacheKeys.length) {
      return cacheKeys[index] as string;
    }
    return null;
  }

  /**
   * Lets a leaf vet values other tabs write to its key and hear about any
   * change it didn't make (another tab's write, a rolled-back batch).
   */
  public watch(
    this: IndexedDBBackend,
    key: string,
    watcher: RemoteWatcher,
  ): void {
    IndexedDBBackend.requireBackend(this, "watch");
    const existing = this.watchers.get(key);
    if (existing === undefined) {
      this.watchers.set(key, [watcher]);
    } else {
      existing.push(watcher);
    }
  }

  /** Starts collecting writes for a synchronous transaction; see StateLeaf.transaction(). */
  public beginTransaction(this: IndexedDBBackend): void {
    IndexedDBBackend.requireBackend(this, "beginTransaction");
    if (this.openTransaction !== null) {
      throw new Error("[Aspen] A transaction is already open");
    }
    this.openTransaction = {
      bufferStart: this.buffer.length,
      cacheBefore: new Map(),
    };
  }

  /** Ends the transaction; resolves once all of its writes commit. */
  public commitTransaction(this: IndexedDBBackend): Promise<void> {
    IndexedDBBackend.requireBackend(this, "commitTransaction");
    const writes = this.buffer.slice(this.requireOpenTransaction().bufferStart);
    this.openTransaction = null;
    if (writes.length > 0 && this.flushTimer === null) {
      this.flushTimer = setTimeout(
        this.flushSoon,
        IndexedDBBackend.BATCH_WINDOW_MS,
      );
    }
    return Promise.all(writes.map((write) => write.done.promise)).then(
      () => undefined,
    );
  }

  /** Drops the transaction's writes and puts the cache back as it was. */
  public rollbackTransaction(this: IndexedDBBackend): void {
    IndexedDBBackend.requireBackend(this, "rollbackTransaction");
    const open = this.requireOpenTransaction();
    this.openTransaction = null;
    for (const write of this.buffer.splice(open.bufferStart)) {
      this.countPending(write.key, -1);
      write.done.reject(
        new Error("[Aspen] Transaction rolled back; nothing was written"),
      );
    }
    for (const [key, entry] of open.cacheBefore) {
      if (entry.present === true) {
        this.cache.set(key, entry.value);
      } else {
        this.cache.delete(key);
      }
    }
  }

  /** Commits buffered writes now instead of at the end of the batch window. */
  public flush(this: IndexedDBBackend): Promise<void> {
    IndexedDBBackend.requireBackend(this, "flush");
    this.flushBuffer();
    return this.tail;
  }

  public async close(this: IndexedDBBackend): Promise<void> {
    IndexedDBBackend.requireBackend(this, "close");
    if (IndexedDBBackend.instance === this) {
      IndexedDBBackend.instance = null;
      IndexedDBBackend.connection = null;
    }
    this.flushBuffer();
    await this.tail;
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", this.flushSoon);
      document.removeEventListener("visibilitychange", this.flushSoon);
    }
    if (this.channel !== null) {
      this.channel.close();
    }
    this.database.close();
  }

  // Public static methods

  public static connect(): Promise<void> {
    if (IndexedDBBackend.connection === null) {
      IndexedDBBackend.connection = IndexedDBBackend.open(
        IndexedDBBackend.DATABASE_NAME,
      ).then(
        IndexedDBBackend.rememberConnection,
        IndexedDBBackend.forgetFailedConnection,
      );
    }
    return IndexedDBBackend.connection;
  }

  /**
   * Cached values are shared with every reader, so they are frozen all the way
   * down. Leaves hand them out without copying; a write replaces the whole value.
   */
  public static freeze<Value>(value: Value): Value {
    if (typeof value !== "object" || value === null) return value;
    if (Object.isFrozen(value) === true) return value;
    Object.freeze(value);
    for (const nested of Object.values(value)) {
      IndexedDBBackend.freeze(nested);
    }
    return value;
  }

  // Private methods

  private stage(this: IndexedDBBackend, write: BufferedWrite): Promise<void> {
    // Failures are logged and rolled back in flushBuffer(); a caller that
    // doesn't await a write shouldn't also get an unhandled rejection.
    write.done.promise.catch(() => undefined);
    this.buffer.push(write);
    this.countPending(write.key, 1);
    // A synchronous transaction's writes stay together; its commit schedules them.
    if (this.flushTimer === null && this.openTransaction === null) {
      this.flushTimer = setTimeout(
        this.flushSoon,
        IndexedDBBackend.BATCH_WINDOW_MS,
      );
    }
    return write.done.promise;
  }

  private rememberForRollback(this: IndexedDBBackend, key: string): void {
    if (this.openTransaction === null) return;
    if (this.openTransaction.cacheBefore.has(key) === true) return;
    this.openTransaction.cacheBefore.set(key, {
      present: this.cache.has(key),
      value: this.cache.get(key),
    });
  }

  private requireOpenTransaction(this: IndexedDBBackend): OpenTransaction {
    if (this.openTransaction === null) {
      throw new Error("[Aspen] No transaction is open");
    }
    return this.openTransaction;
  }

  private countPending(
    this: IndexedDBBackend,
    key: string,
    change: number,
  ): void {
    let count = change;
    const existing = this.pendingWrites.get(key);
    if (existing !== undefined) {
      count = existing + change;
    }
    if (count === 0) {
      this.pendingWrites.delete(key);
    } else {
      this.pendingWrites.set(key, count);
    }
  }

  /** Puts a key back to its committed value unless a newer write is pending; true if that changed the cache. */
  private restoreCommitted(this: IndexedDBBackend, key: string): boolean {
    if (this.pendingWrites.has(key) === true) return false;
    if (Shape.sameData(this.cache.get(key), this.committed.get(key)) === true) {
      return false;
    }
    if (this.committed.has(key) === true) {
      this.cache.set(key, this.committed.get(key));
    } else {
      this.cache.delete(key);
    }
    return true;
  }

  private notifyWatchers(this: IndexedDBBackend, keys: Iterable<string>): void {
    for (const key of keys) {
      const watchers = this.watchers.get(key);
      if (watchers === undefined) continue;
      for (const watcher of watchers) {
        watcher.changed();
      }
    }
  }

  private flushBuffer(this: IndexedDBBackend): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.openTransaction !== null) return;
    if (this.buffer.length === 0) return;
    const batch = this.buffer;
    this.buffer = [];

    this.tail = this.tail.then(() => {
      if (this.connectionLost === true) {
        this.keepInMemory(batch);
        return;
      }
      return new Promise<void>((resolve) => {
        let transaction: IDBTransaction;
        try {
          transaction = this.database.transaction(
            IndexedDBBackend.OBJECT_STORE_NAME,
            "readwrite",
          );
        } catch (error) {
          // The connection closed without telling us first.
          if (
            error instanceof DOMException &&
            error.name === "InvalidStateError"
          ) {
            this.markConnectionLost();
            this.keepInMemory(batch);
          } else {
            this.rollBack(batch, error);
          }
          resolve();
          return;
        }
        const store = transaction.objectStore(
          IndexedDBBackend.OBJECT_STORE_NAME,
        );
        const recomputed = new Map<BufferedWrite, unknown>();
        const refused = new Map<BufferedWrite, unknown>();
        // What each modify read: the truth in IndexedDB at that moment.
        const seen = new Map<BufferedWrite, CachedEntry>();

        // Requests run in the order they're issued, and a modify has to read
        // before it writes, so writes after it wait for its read.
        let index = 0;
        const issueNext = (): void => {
          while (index < batch.length) {
            const write = batch[index] as BufferedWrite;
            index += 1;
            if (write.kind === "put") {
              store.put(write.value, write.key);
            } else if (write.kind === "delete") {
              store.delete(write.key);
            } else {
              const read = store.get(write.key);
              read.onsuccess = () => {
                seen.set(write, {
                  present: read.result !== undefined,
                  value: IndexedDBBackend.freeze(read.result),
                });
                try {
                  const next = IndexedDBBackend.freeze(
                    structuredClone(write.recompute(read.result)),
                  );
                  store.put(next, write.key);
                  recomputed.set(write, next);
                } catch (error) {
                  refused.set(write, error);
                }
                issueNext();
              };
              return;
            }
          }
        };

        transaction.oncomplete = () => {
          const changed = new Set<string>();
          for (const write of batch) {
            this.countPending(write.key, -1);
            if (write.kind === "put") {
              this.committed.set(write.key, write.value);
              write.done.resolve();
            } else if (write.kind === "delete") {
              this.committed.delete(write.key);
              write.done.resolve();
            } else if (refused.has(write) === true) {
              // Nothing landed for this one: drop its optimistic value and
              // take what the transaction found stored.
              const found = seen.get(write);
              if (found !== undefined && found.present === true) {
                this.committed.set(write.key, found.value);
              }
              if (this.restoreCommitted(write.key) === true) {
                changed.add(write.key);
              }
              write.done.reject(refused.get(write));
            } else {
              const landed = recomputed.get(write);
              this.committed.set(write.key, landed);
              // Another tab got there first: show what actually landed.
              if (
                this.pendingWrites.has(write.key) === false &&
                Shape.sameData(this.cache.get(write.key), landed) === false
              ) {
                this.cache.set(write.key, landed);
                changed.add(write.key);
              }
              write.done.resolve();
            }
          }
          this.notifyWatchers(changed);
          if (this.channel !== null) {
            for (const key of new Set(batch.map((write) => write.key))) {
              this.channel.postMessage({ key });
            }
          }
          resolve();
        };

        transaction.onabort = () => {
          this.rollBack(batch, transaction.error);
          resolve();
        };

        issueNext();
      });
    });
  }

  /** A failed batch: every key goes back to its committed value and re-renders. */
  private rollBack(
    this: IndexedDBBackend,
    batch: readonly BufferedWrite[],
    cause: unknown,
  ): void {
    const error = IndexedDBBackend.fatal(
      `IndexedDB batch of ${batch.length} write(s) failed and was rolled back.`,
      cause,
    );
    console.error(error);
    for (const write of batch) {
      this.countPending(write.key, -1);
      write.done.reject(error);
    }
    const changed = new Set<string>();
    for (const write of batch) {
      if (this.restoreCommitted(write.key) === true) {
        changed.add(write.key);
      }
    }
    this.notifyWatchers(changed);
  }

  /**
   * With no connection left, a batch has nowhere to go: its values stay in
   * the cache (the page keeps showing them) and its writes resolve, so code
   * awaiting them carries on. Nothing is saved.
   */
  private keepInMemory(
    this: IndexedDBBackend,
    batch: readonly BufferedWrite[],
  ): void {
    for (const write of batch) {
      this.countPending(write.key, -1);
      if (this.cache.has(write.key) === true) {
        this.committed.set(write.key, this.cache.get(write.key));
      } else {
        this.committed.delete(write.key);
      }
      write.done.resolve();
    }
  }

  private markConnectionLost(this: IndexedDBBackend): void {
    if (this.connectionLost === true) return;
    this.connectionLost = true;
    this.database.close();
    console.warn(
      "[Aspen] The IndexedDB connection is gone: the database was deleted, upgraded in another tab, or closed by the browser. This tab keeps working from memory, but changes are no longer saved. Reload to reconnect.",
    );
    for (const listener of [...this.lostListeners]) {
      listener();
    }
    this.lostListeners.clear();
  }

  private refreshFromOtherTab(
    this: IndexedDBBackend,
    event: MessageEvent,
  ): void {
    const message: unknown = event.data;
    if (Shape.isPlainObject(message) === false) return;
    const key = message["key"];
    if (typeof key !== "string") return;
    if (this.connectionLost === true) return;

    // Queued behind this tab's committing batches, so the read sees them.
    this.tail = this.tail
      .then(async () => {
        if (this.connectionLost === true) return;
        const store = this.database
          .transaction(IndexedDBBackend.OBJECT_STORE_NAME, "readonly")
          .objectStore(IndexedDBBackend.OBJECT_STORE_NAME);
        const [count, found] = await Promise.all([
          RequestSettler.settle(store.count(key)),
          RequestSettler.settle(store.get(key)),
        ]);

        const watchers = this.watchers.get(key);
        if (count === 0) {
          if (watchers !== undefined) {
            console.warn(
              `[Aspen] Another tab removed "${key}", which this tab still uses; keeping this tab's value`,
            );
            return;
          }
          this.committed.delete(key);
          if (this.pendingWrites.has(key) === false) this.cache.delete(key);
          return;
        }

        const value = IndexedDBBackend.freeze(found);
        if (watchers !== undefined) {
          for (const watcher of watchers) {
            if (watcher.accepts(value) === false) {
              console.warn(
                `[Aspen] Another tab wrote a value for "${key}" that this tab rejects (a different app version?); keeping this tab's value`,
              );
              return;
            }
          }
        }
        this.committed.set(key, value);
        // A write from this tab is still on its way and lands after this one.
        if (this.pendingWrites.has(key) === true) return;
        if (Shape.sameData(value, this.cache.get(key)) === true) return;
        this.cache.set(key, value);
        this.notifyWatchers([key]);
      })
      .catch((error: unknown) => {
        console.error(
          `[Aspen] Could not refresh "${key}" after another tab wrote it`,
          error,
        );
      });
  }

  // Private static methods

  private static async open(databaseName: string): Promise<IndexedDBBackend> {
    if (typeof indexedDB === "undefined") {
      throw new Error(
        "[Aspen] IndexedDB is required and not available in this environment.",
      );
    }

    let database: IDBDatabase;
    try {
      const openRequest = indexedDB.open(databaseName, 1);
      openRequest.onupgradeneeded = IndexedDBBackend.createObjectStoreOnUpgrade;
      database = await RequestSettler.settle(openRequest);
    } catch (error) {
      throw IndexedDBBackend.fatal("Could not open IndexedDB.", error);
    }

    if (
      database.objectStoreNames.contains(IndexedDBBackend.OBJECT_STORE_NAME) ===
      false
    ) {
      database.close();
      throw new Error(
        `[Aspen] IndexedDB database "${databaseName}" has no "${IndexedDBBackend.OBJECT_STORE_NAME}" store. It was not created by Aspen.`,
      );
    }

    try {
      const store = database
        .transaction(IndexedDBBackend.OBJECT_STORE_NAME, "readonly")
        .objectStore(IndexedDBBackend.OBJECT_STORE_NAME);
      const [keys, values] = await Promise.all([
        RequestSettler.settle(store.getAllKeys()),
        RequestSettler.settle(store.getAll()),
      ]);

      const CACHE = new Map<string, unknown>();
      for (const [index, key] of keys.entries()) {
        CACHE.set(String(key), IndexedDBBackend.freeze(values[index]));
      }
      return new IndexedDBBackend(database, CACHE);
    } catch (error) {
      database.close();
      throw IndexedDBBackend.fatal("Could not read IndexedDB.", error);
    }
  }

  private static requireBackend(self: unknown, method: string): void {
    if (self instanceof IndexedDBBackend === false) {
      throw new Error(
        `[Aspen] ${method}() was called without its storage backend as \`this\`. Call it as storage.${method}(...) or wrap it in a function.`,
      );
    }
  }

  private static fatal(message: string, cause: unknown): Error {
    return new Error(`[Aspen] ${message}`, { cause });
  }

  private static createObjectStoreOnUpgrade(
    event: IDBVersionChangeEvent,
  ): void {
    (event.target as IDBOpenDBRequest).result.createObjectStore(
      IndexedDBBackend.OBJECT_STORE_NAME,
    );
  }

  private static rememberConnection(backend: IndexedDBBackend): void {
    IndexedDBBackend.instance = backend;
  }

  private static forgetFailedConnection(error: unknown): never {
    IndexedDBBackend.connection = null;
    throw error;
  }
}
