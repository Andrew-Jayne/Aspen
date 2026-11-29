import type { ElementClass } from "./dom.ts";
import type { StateLeaf } from "./leaf.ts";
import { Shape } from "./shape.ts";

/** Ref names to the element class each must be: { save: HTMLButtonElement }. */
type RefClasses = Readonly<Record<string, ElementClass<Element>>>;

/** The elements a mounted view found for its refs, typed by their classes. */
type ViewRefs<Refs extends RefClasses> = {
  readonly [Name in keyof Refs]: InstanceType<Refs[Name]>;
};

/** A view in the page. Unmounting undoes everything its setup registered. */
interface ViewInstance extends Disposable {
  /** The top-level nodes this view inserted. */
  readonly nodes: readonly ChildNode[];
  readonly mounted: boolean;
  unmount(): void;
}

/** What setup gets: this instance's refs, plus registrations that end at unmount. */
interface ViewContext<Refs extends RefClasses> {
  readonly refs: ViewRefs<Refs>;
  /** Aborts at unmount: pass it to fetch() or anything else that takes one. */
  readonly signal: AbortSignal;
  /** Keeps an unbind function (from Bind.*) until unmount. */
  bind(unbind: () => void): void;
  /** addEventListener, removed at unmount. */
  on<Type extends keyof HTMLElementEventMap>(
    target: EventTarget,
    type: Type,
    handler: (event: HTMLElementEventMap[Type]) => void,
  ): void;
  on(target: EventTarget, type: string, handler: (event: Event) => void): void;
  /** leaf.listen(render), unlistened at unmount. */
  listen(leaf: StateLeaf<unknown>, render: () => void): void;
  /** Unmounts this view from inside it, such as a toast's dismiss button. */
  unmount(): void;
  /** Mounts a child view that unmounts with this one. */
  mount(view: View<void>, host: ParentNode): ViewInstance;
  mount<ChildProps>(
    view: View<ChildProps>,
    host: ParentNode,
    props: ChildProps,
  ): ViewInstance;
}

interface ViewDefinition<Refs extends RefClasses, Props> {
  /** Used in error messages; defaults to a description of the first element. */
  readonly name?: string | null;
  /** Static HTML, usually a file imported with ?raw. Parsed once. */
  readonly html: string;
  /** Every data-ref in the HTML, with the element class it must be. */
  readonly refs: Refs;
  /** Wires behaviour to the refs. Omit it for a purely static view. */
  readonly setup?: ((view: ViewContext<Refs>, props: Props) => void) | null;
}

class MountedView<Refs extends RefClasses>
  implements ViewContext<Refs>, ViewInstance
{
  public readonly refs: ViewRefs<Refs>;
  public readonly nodes: readonly ChildNode[];
  private readonly host: ParentNode;
  private readonly controller = new AbortController();
  private readonly cleanups: (() => void)[] = [];
  private readonly children = new Set<MountedView<RefClasses>>();
  private parent: MountedView<RefClasses> | null = null;
  private isMounted = true;

  // Hosts to the views mounted in them, so replace() can unmount them first.
  private static readonly byHost = new WeakMap<
    ParentNode,
    Set<MountedView<RefClasses>>
  >();

  public constructor(
    refs: ViewRefs<Refs>,
    nodes: readonly ChildNode[],
    host: ParentNode,
  ) {
    this.refs = refs;
    this.nodes = nodes;
    this.host = host;
    const inHost = MountedView.byHost.get(host);
    if (inHost === undefined) {
      MountedView.byHost.set(host, new Set([this]));
    } else {
      inHost.add(this);
    }
  }

  // Getters

  public get signal(): AbortSignal {
    return this.controller.signal;
  }

  public get mounted(): boolean {
    return this.isMounted;
  }

  // Public methods

  public bind(unbind: () => void): void {
    this.requireMounted("bind");
    if (typeof unbind !== "function") {
      throw new Error(
        "[Aspen] view.bind() needs the unbind function a Bind.* call returns",
      );
    }
    this.cleanups.push(unbind);
  }

  public on(
    target: EventTarget,
    type: string,
    handler: (event: Event) => void,
  ): void {
    this.requireMounted("on");
    target.addEventListener(type, handler, { signal: this.controller.signal });
  }

  public listen(leaf: StateLeaf<unknown>, render: () => void): void {
    this.requireMounted("listen");
    this.cleanups.push(leaf.listen(render));
  }

  public mount<ChildProps>(
    view: View<ChildProps>,
    host: ParentNode,
    props: ChildProps | null = null,
  ): ViewInstance {
    this.requireMounted("mount");
    const child = view.mount(
      host,
      props as ChildProps,
    ) as MountedView<RefClasses>;
    child.parent = this as unknown as MountedView<RefClasses>;
    this.children.add(child);
    return child;
  }

  public unmount(): void {
    if (this.isMounted === false) return;
    this.isMounted = false;
    for (const child of [...this.children]) {
      child.unmount();
    }
    this.controller.abort();

    // Run every cleanup even if one throws; report the first failure after.
    let failed = false;
    let failure: unknown = null;
    for (const cleanup of this.cleanups.splice(0).reverse()) {
      try {
        cleanup();
      } catch (error) {
        if (failed === false) {
          failed = true;
          failure = error;
        }
      }
    }
    for (const node of this.nodes) {
      node.remove();
    }

    const inHost = MountedView.byHost.get(this.host);
    if (inHost !== undefined) {
      inHost.delete(this as unknown as MountedView<RefClasses>);
    }
    if (this.parent !== null) {
      this.parent.children.delete(this as unknown as MountedView<RefClasses>);
      this.parent = null;
    }
    if (failed === true) {
      throw failure;
    }
  }

  public [Symbol.dispose](): void {
    this.unmount();
  }

  // Public static methods

  public static unmountAllIn(host: ParentNode): void {
    const inHost = MountedView.byHost.get(host);
    if (inHost === undefined) return;
    for (const view of [...inHost]) {
      view.unmount();
    }
  }

  // Private methods

  private requireMounted(method: string): void {
    if (this.isMounted === false) {
      throw new Error(
        `[Aspen] view.${method}() was called after the view unmounted. Check view.signal.aborted after any await in setup.`,
      );
    }
  }
}

/**
 * Static HTML from a file, plus the TS that brings it to life.
 *
 *   import CARD from "./card.html?raw";
 *
 *   export const Card = View.define({
 *     html: CARD,
 *     refs: { name: HTMLElement, save: HTMLButtonElement },
 *     setup(view, props: { profile: StateLeaf<Profile> }) {
 *       view.bind(Bind.text(props.profile, view.refs.name, (p) => p.name));
 *       view.on(view.refs.save, "click", save);
 *     },
 *   });
 *
 *   const card = Card.mount(host, { profile });  // or Card.replace(host, ...)
 *   card.unmount();                              // or `using card = ...`
 *
 * The HTML says what is there; setup says what it does. Elements are found
 * by data-ref, scoped to each instance, so a view can be mounted any number
 * of times. Every ref is checked when the view is defined: a missing,
 * duplicated, undeclared or wrongly typed ref throws at import, not on the
 * first click. Dynamic content goes through Bind and textContent, never
 * through HTML strings.
 */
class View<Props = void> {
  public readonly name: string;
  private readonly template: HTMLTemplateElement;
  private readonly refClasses: RefClasses;
  private readonly setup:
    | ((view: ViewContext<RefClasses>, props: Props) => void)
    | null;

  private constructor(
    name: string,
    template: HTMLTemplateElement,
    refClasses: RefClasses,
    setup: ((view: ViewContext<RefClasses>, props: Props) => void) | null,
  ) {
    this.name = name;
    this.template = template;
    this.refClasses = refClasses;
    this.setup = setup;
    Object.freeze(this);
  }

  // Public methods

  /** Appends a fresh copy to `host` and runs setup on it. */
  public mount(
    this: View<Props>,
    host: ParentNode,
    props: Props,
  ): ViewInstance {
    View.requireView(this, "mount");
    if (
      typeof host !== "object" ||
      host === null ||
      "append" in host === false
    ) {
      throw new Error(
        `[Aspen] ${this.name}.mount() needs an element (or fragment) to mount into`,
      );
    }
    const fragment = document.importNode(this.template.content, true);
    const refs: Record<string, Element> = {};
    for (const element of fragment.querySelectorAll("[data-ref]")) {
      const refName = element.getAttribute("data-ref") as string;
      // define() already checked built-ins; custom elements upgrade on import.
      const type = this.refClasses[refName] as ElementClass<Element>;
      if (element instanceof type === false) {
        throw new Error(
          `[Aspen] ${this.name}: ref "${refName}" must be ${type.name}, found ${(element as Element).constructor.name}`,
        );
      }
      refs[refName] = element;
    }

    const instance = new MountedView<RefClasses>(
      Object.freeze(refs) as ViewRefs<RefClasses>,
      [...fragment.childNodes],
      host,
    );
    host.append(fragment);
    if (this.setup !== null) {
      try {
        this.setup(instance, props);
      } catch (error) {
        instance.unmount();
        throw error;
      }
    }
    return instance;
  }

  /** Unmounts the views mounted in `host`, clears it, then mounts this one. */
  public replace(
    this: View<Props>,
    host: ParentNode,
    props: Props,
  ): ViewInstance {
    View.requireView(this, "replace");
    MountedView.unmountAllIn(host);
    host.replaceChildren();
    return this.mount(host, props);
  }

  // Public static methods

  public static define<const Refs extends RefClasses, Props = void>(
    definition: ViewDefinition<Refs, Props>,
  ): View<Props> {
    if (Shape.isPlainObject(definition) === false) {
      throw new Error("[Aspen] View.define() needs { html, refs, setup }");
    }
    if (typeof definition.html !== "string") {
      throw new Error(
        "[Aspen] View.define() needs html as a string, such as a file imported with ?raw",
      );
    }
    if (Shape.isPlainObject(definition.refs) === false) {
      throw new Error(
        "[Aspen] View.define() needs refs: { name: HTMLElement, ... } ({} for none)",
      );
    }
    for (const [refName, type] of Object.entries(definition.refs)) {
      if (typeof type !== "function") {
        throw new Error(
          `[Aspen] View ref "${refName}" needs an element class, such as HTMLButtonElement`,
        );
      }
    }
    let setup: ((view: ViewContext<RefClasses>, props: Props) => void) | null =
      null;
    if (definition.setup !== undefined && definition.setup !== null) {
      if (typeof definition.setup !== "function") {
        throw new Error("[Aspen] View setup must be a function");
      }
      setup = definition.setup as unknown as (
        view: ViewContext<RefClasses>,
        props: Props,
      ) => void;
    }

    const template = document.createElement("template");
    template.innerHTML = definition.html;

    let name = "View";
    if (definition.name !== undefined && definition.name !== null) {
      name = definition.name;
    } else if (template.content.firstElementChild !== null) {
      const first = template.content.firstElementChild;
      name = `View <${first.localName}>`;
      if (first.classList.length > 0) {
        name = `View <${first.localName}.${[...first.classList].join(".")}>`;
      }
    }

    const found = new Set<string>();
    for (const element of template.content.querySelectorAll("[data-ref]")) {
      const refName = element.getAttribute("data-ref") as string;
      if (refName === "") {
        throw new Error(`[Aspen] ${name}: data-ref needs a name`);
      }
      if (Object.hasOwn(definition.refs, refName) === false) {
        throw new Error(
          `[Aspen] ${name}: data-ref="${refName}" isn't declared. Add it to refs ({ ${refName}: HTMLElement }) or remove the attribute.`,
        );
      }
      if (found.has(refName) === true) {
        throw new Error(
          `[Aspen] ${name}: data-ref="${refName}" appears more than once. Refs name one element each.`,
        );
      }
      found.add(refName);
      const type = definition.refs[refName] as ElementClass<Element>;
      // Custom elements aren't upgraded inside a template; mount() checks them.
      if (
        element instanceof type === false &&
        (typeof customElements === "undefined" ||
          customElements.getName(
            type as unknown as CustomElementConstructor,
          ) === null)
      ) {
        throw new Error(
          `[Aspen] ${name}: data-ref="${refName}" must be ${type.name}, found <${(element as Element).localName}> (${(element as Element).constructor.name})`,
        );
      }
    }
    for (const refName of Object.keys(definition.refs)) {
      if (found.has(refName) === false) {
        throw new Error(
          `[Aspen] ${name}: ref "${refName}" is declared, but no element has data-ref="${refName}"`,
        );
      }
    }

    return new View<Props>(
      name,
      template,
      Object.freeze({ ...definition.refs }),
      setup,
    );
  }

  // Private static methods

  private static requireView(self: unknown, method: string): void {
    if (self instanceof View === false) {
      throw new Error(
        `[Aspen] ${method}() was called without its view as \`this\`. Call it as MyView.${method}(...)`,
      );
    }
  }
}

export type { ViewContext, ViewDefinition, ViewInstance, ViewRefs };
export { View };
