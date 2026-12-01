import { Dom } from "./dom.ts";
import { StateLeaf } from "./leaf.ts";
import { Shape, ShapeKind } from "./shape.ts";
import type { View, ViewInstance } from "./view.ts";

type Unbind = (() => void) & Disposable;

type TextValue = string | number | boolean;

type AttributeValue = string | number | boolean | null;

type ValueControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

interface KeyedViews<ValueType, Item, ItemProps> {
  readonly items: (value: ValueType) => readonly Item[];
  readonly key: (item: Item) => string;
  readonly view: View<ItemProps>;
  readonly props: (item: Item) => ItemProps;
}

export class Bind {
  // Public static methods

  // @overload
  public static text(leaf: StateLeaf<TextValue>, element: Node): Unbind;

  // @overload
  public static text<ValueType>(
    leaf: StateLeaf<ValueType>,
    element: Node,
    format: (value: ValueType) => string,
  ): Unbind;

  public static text<ValueType>(
    leaf: StateLeaf<ValueType>,
    element: Node,
    format: ((value: ValueType) => string) | null = null,
  ): Unbind {
    Bind.requireLeaf(leaf, "text");
    function renderBoundText(): void {
      const value = leaf.value;
      if (format !== null) {
        element.textContent = format(value);
        return;
      }
      if (
        typeof value !== "string" &&
        typeof value !== "number" &&
        typeof value !== "boolean"
      ) {
        throw new Error(
          `[Aspen] Bind.text() on "${leaf.storageKey}" got ${typeof value}; pass a format function for non-primitive leaves`,
        );
      }
      element.textContent = String(value);
    }
    return Bind.subscribe(leaf, renderBoundText, []);
  }

  public static value(
    leaf: StateLeaf<string | number>,
    control: ValueControl,
  ): Unbind {
    Bind.requireLeaf(leaf, "value");
    switch (leaf.shape.kind) {
      case ShapeKind.String:
      case ShapeKind.Enum:
      case ShapeKind.Number:
        break;
      default:
        throw new Error(
          `[Aspen] Bind.value() needs a string, number or enum leaf; "${leaf.storageKey}" is ${leaf.shape.describe()}`,
        );
    }
    function parse(raw: string): string | number | null {
      if (leaf.shape.kind !== ShapeKind.Number) {
        return raw;
      }
      if (raw.trim() === "") {
        return null;
      }
      const parsed = Number(raw);
      if (Number.isFinite(parsed) === false) {
        return null;
      }
      return parsed;
    }

    function renderBoundValue(): void {
      control.removeAttribute("aria-invalid");
      const current = leaf.value;
      if (parse(control.value) !== current) {
        control.value = String(current);
      }
    }

    function commitInput(): void {
      const candidate = parse(control.value);
      if (candidate === null || leaf.accepts(candidate) === false) {
        control.setAttribute("aria-invalid", "true");
        return;
      }
      control.removeAttribute("aria-invalid");
      if (candidate === leaf.value) {
        return;
      }
      void leaf.update(candidate);
    }

    control.addEventListener("input", commitInput);
    control.addEventListener("change", renderBoundValue);
    return Bind.subscribe(leaf, renderBoundValue, [
      () => control.removeEventListener("input", commitInput),
      () => control.removeEventListener("change", renderBoundValue),
    ]);
  }

  public static checked(
    leaf: StateLeaf<boolean>,
    checkbox: HTMLInputElement,
  ): Unbind {
    Bind.requireLeaf(leaf, "checked");
    if (leaf.shape.kind !== ShapeKind.Boolean) {
      throw new Error(
        `[Aspen] Bind.checked() needs a boolean leaf; "${leaf.storageKey}" is ${leaf.shape.describe()}`,
      );
    }
    if (checkbox.type !== "checkbox") {
      throw new Error(
        `[Aspen] Bind.checked() needs <input type="checkbox">, got type="${checkbox.type}"`,
      );
    }
    function renderBoundChecked(): void {
      checkbox.checked = leaf.value;
    }
    function commitChecked(): void {
      if (checkbox.checked === leaf.value) {
        return;
      }
      void leaf.update(checkbox.checked);
    }
    checkbox.addEventListener("change", commitChecked);
    return Bind.subscribe(leaf, renderBoundChecked, [
      () => checkbox.removeEventListener("change", commitChecked),
    ]);
  }

  public static toggleClass(
    leaf: StateLeaf<boolean>,
    element: Element,
    className: string,
  ): Unbind;
  public static toggleClass<ValueType>(
    leaf: StateLeaf<ValueType>,
    element: Element,
    className: string,
    when: (value: ValueType) => boolean,
  ): Unbind;
  public static toggleClass<ValueType>(
    leaf: StateLeaf<ValueType>,
    element: Element,
    className: string,
    when: ((value: ValueType) => boolean) | null = null,
  ): Unbind {
    Bind.requireLeaf(leaf, "toggleClass");
    if (when === null && leaf.shape.kind !== ShapeKind.Boolean) {
      throw new Error(
        `[Aspen] Bind.toggleClass() on "${leaf.storageKey}" needs a when(value) function for a ${leaf.shape.describe()} leaf`,
      );
    }
    function renderBoundClass(): void {
      const value = leaf.value;
      if (when === null) {
        element.classList.toggle(className, value === true);
        return;
      }
      element.classList.toggle(className, when(value));
    }
    return Bind.subscribe(leaf, renderBoundClass, []);
  }

  public static attribute(
    leaf: StateLeaf<AttributeValue>,
    element: Element,
    name: string,
  ): Unbind;
  public static attribute<ValueType>(
    leaf: StateLeaf<ValueType>,
    element: Element,
    name: string,
    format: (value: ValueType) => AttributeValue,
  ): Unbind;
  public static attribute<ValueType>(
    leaf: StateLeaf<ValueType>,
    element: Element,
    name: string,
    format: ((value: ValueType) => AttributeValue) | null = null,
  ): Unbind {
    Bind.requireLeaf(leaf, "attribute");
    function renderBoundAttribute(): void {
      let value: unknown = leaf.value;
      if (format !== null) {
        value = format(leaf.value);
      }
      if (value === null || value === false) {
        element.removeAttribute(name);
        return;
      }
      if (value === true) {
        element.setAttribute(name, "");
        return;
      }
      if (typeof value !== "string" && typeof value !== "number") {
        throw new Error(
          `[Aspen] Bind.attribute() on "${leaf.storageKey}" got ${typeof value}; pass a format function that returns a string, number, boolean or null`,
        );
      }
      element.setAttribute(name, String(value));
    }
    return Bind.subscribe(leaf, renderBoundAttribute, []);
  }

  public static variant(leaf: StateLeaf<string>, container: Element): Unbind;
  public static variant<ValueType>(
    leaf: StateLeaf<ValueType>,
    container: Element,
    pick: (value: ValueType) => string | null,
  ): Unbind;
  public static variant<ValueType>(
    leaf: StateLeaf<ValueType>,
    container: Element,
    pick: ((value: ValueType) => string | null) | null = null,
  ): Unbind {
    Bind.requireLeaf(leaf, "variant");
    function renderBoundVariant(): void {
      if (pick !== null) {
        Dom.showVariant(container, pick(leaf.value));
        return;
      }
      if (typeof leaf.value !== "string") {
        throw new Error(
          `[Aspen] Bind.variant() on "${leaf.storageKey}" got ${typeof leaf.value}; pass a pick function for non-string leaves`,
        );
      }
      Dom.showVariant(container, leaf.value);
    }
    return Bind.subscribe(leaf, renderBoundVariant, []);
  }

  public static list<Item>(
    leaf: StateLeaf<readonly Item[]>,
    container: Element,
    renderItem: (item: Item, index: number) => Node,
  ): Unbind;
  public static list<ValueType, Item>(
    leaf: StateLeaf<ValueType>,
    container: Element,
    renderItem: (item: Item, index: number) => Node,
    items: (value: ValueType) => readonly Item[],
  ): Unbind;
  public static list<ValueType, Item>(
    leaf: StateLeaf<ValueType>,
    container: Element,
    renderItem: (item: Item, index: number) => Node,
    items: ((value: ValueType) => readonly Item[]) | null = null,
  ): Unbind {
    Bind.requireLeaf(leaf, "list");
    function renderBoundList(): void {
      let entries: unknown = leaf.value;
      if (items !== null) {
        entries = items(leaf.value);
      }
      if (Array.isArray(entries) === false) {
        throw new Error(
          `[Aspen] Bind.list() on "${leaf.storageKey}" needs an array; pass items(value) to pick one out`,
        );
      }
      container.replaceChildren(
        ...(entries as readonly Item[]).map((item, index) =>
          renderItem(item, index),
        ),
      );
    }
    return Bind.subscribe(leaf, renderBoundList, []);
  }

  public static views<ValueType, Item, ItemProps>(
    leaf: StateLeaf<ValueType>,
    container: Element,
    keyed: KeyedViews<ValueType, Item, ItemProps>,
  ): Unbind {
    Bind.requireLeaf(leaf, "views");
    let mounted = new Map<string, { item: Item; view: ViewInstance }>();

    function renderBoundViews(): void {
      const entries: unknown = keyed.items(leaf.value);
      if (Array.isArray(entries) === false) {
        throw new Error(
          `[Aspen] Bind.views() on "${leaf.storageKey}": items(value) must return an array`,
        );
      }
      const next = new Map<string, { item: Item; view: ViewInstance }>();
      for (const item of entries as readonly Item[]) {
        const itemKey = keyed.key(item);
        if (typeof itemKey !== "string") {
          throw new Error(
            `[Aspen] Bind.views() on "${leaf.storageKey}": key(item) must return a string`,
          );
        }
        if (next.has(itemKey) === true) {
          throw new Error(
            `[Aspen] Bind.views() on "${leaf.storageKey}": two items share the key "${itemKey}"`,
          );
        }
        const existing = mounted.get(itemKey);
        if (
          existing !== undefined &&
          Shape.sameData(existing.item, item) === true
        ) {
          next.set(itemKey, existing);
          mounted.delete(itemKey);
          continue;
        }
        if (existing !== undefined) {
          existing.view.unmount();
          mounted.delete(itemKey);
        }
        next.set(itemKey, {
          item,
          view: keyed.view.mount(container, keyed.props(item)),
        });
      }
      for (const gone of mounted.values()) {
        gone.view.unmount();
      }
      mounted = next;

      let cursor = container.firstChild;
      for (const { view } of next.values()) {
        for (const node of view.nodes) {
          if (node === cursor) {
            cursor = cursor.nextSibling;
          } else {
            container.insertBefore(node, cursor);
          }
        }
      }
    }

    return Bind.subscribe(leaf, renderBoundViews, [
      () => {
        for (const { view } of mounted.values()) {
          view.unmount();
        }
        mounted.clear();
      },
    ]);
  }

  // Private static methods

  private static subscribe<ValueType>(
    leaf: StateLeaf<ValueType>,
    render: () => void,
    cleanups: (() => void)[],
  ): Unbind {
    render();
    const unlisten = leaf.listen(render);
    const unbind = (): void => {
      unlisten();
      for (const cleanup of cleanups.splice(0)) {
        cleanup();
      }
    };
    unbind[Symbol.dispose] = unbind;
    return unbind;
  }

  private static requireLeaf(leaf: unknown, method: string): void {
    if (leaf instanceof StateLeaf === false) {
      throw new Error(
        `[Aspen] Bind.${method}() needs a StateLeaf as its first argument`,
      );
    }
  }
}
