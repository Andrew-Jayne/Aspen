import type { ElementClass } from "./dom.ts";
import type { StateLeaf } from "./leaf.ts";
import { Shape } from "./shape.ts";

type RefClasses = Readonly<Record<string, ElementClass<Element>>>;

type ViewRefs<Refs extends RefClasses> = {
  readonly [Name in keyof Refs]: InstanceType<Refs[Name]>;
};

interface ViewInstance extends Disposable {
  readonly nodes: readonly ChildNode[];
  readonly mounted: boolean;
  unmount(): void;
}

interface ViewContext<Refs extends RefClasses> {
  readonly refs: ViewRefs<Refs>;
  readonly signal: AbortSignal;
  bind(unbind: () => void): void;
  on<Type extends keyof HTMLElementEventMap>(
    target: EventTarget,
    type: Type,
    handler: (event: HTMLElementEventMap[Type]) => void,
  ): void;
  on(target: EventTarget, type: string, handler: (event: Event) => void): void;
  listen(leaf: StateLeaf<unknown>, render: () => void): void;
  unmount(): void;
  mount(view: View<void>, host: ParentNode): ViewInstance;
  mount<ChildProps>(
    view: View<ChildProps>,
    host: ParentNode,
    props: ChildProps,
  ): ViewInstance;
}

interface ViewDefinition<Refs extends RefClasses, Props> {
  readonly name?: string | null;
  readonly html: string;
  readonly refs: Refs;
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
    if (this.isMounted === false) {
      return;
    }
    this.isMounted = false;
    for (const child of [...this.children]) {
      child.unmount();
    }
    this.controller.abort();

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
    if (inHost === undefined) {
      return;
    }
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
