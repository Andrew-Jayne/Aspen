type ElementClass<Found extends Element> = abstract new (
  ...args: never[]
) => Found;

/**
 * Get it from the DOM or throw. Every lookup names the element type it
 * expects and fails loudly, with the selector, when the markup drifts, so
 * callers get a typed element instead of a nullable one.
 */
export class Dom {
  // Public static methods

  /** The element with this id, checked to be `type`. Searches `document` when `root` is null. */
  public static getById<Found extends Element>(
    id: string,
    type: ElementClass<Found>,
    root: NonElementParentNode | null = null,
  ): Found {
    let scope: NonElementParentNode = document;
    if (root !== null) {
      scope = root;
    }
    return Dom.expect(scope.getElementById(id), type, `#${id}`);
  }

  public static getElement(
    id: string,
    root: NonElementParentNode | null = null,
  ): HTMLElement {
    return Dom.getById(id, HTMLElement, root);
  }

  public static getInput(
    id: string,
    root: NonElementParentNode | null = null,
  ): HTMLInputElement {
    return Dom.getById(id, HTMLInputElement, root);
  }

  public static getSelect(
    id: string,
    root: NonElementParentNode | null = null,
  ): HTMLSelectElement {
    return Dom.getById(id, HTMLSelectElement, root);
  }

  public static getTextArea(
    id: string,
    root: NonElementParentNode | null = null,
  ): HTMLTextAreaElement {
    return Dom.getById(id, HTMLTextAreaElement, root);
  }

  public static getButton(
    id: string,
    root: NonElementParentNode | null = null,
  ): HTMLButtonElement {
    return Dom.getById(id, HTMLButtonElement, root);
  }

  public static getForm(
    id: string,
    root: NonElementParentNode | null = null,
  ): HTMLFormElement {
    return Dom.getById(id, HTMLFormElement, root);
  }

  public static getDialog(
    id: string,
    root: NonElementParentNode | null = null,
  ): HTMLDialogElement {
    return Dom.getById(id, HTMLDialogElement, root);
  }

  public static getCanvas(
    id: string,
    root: NonElementParentNode | null = null,
  ): HTMLCanvasElement {
    return Dom.getById(id, HTMLCanvasElement, root);
  }

  public static getTemplate(
    id: string,
    root: NonElementParentNode | null = null,
  ): HTMLTemplateElement {
    return Dom.getById(id, HTMLTemplateElement, root);
  }

  /** The first match for `selector`, checked to be `type`. */
  public static query<Found extends Element>(
    selector: string,
    type: ElementClass<Found>,
    root: ParentNode | null = null,
  ): Found {
    let scope: ParentNode = document;
    if (root !== null) {
      scope = root;
    }
    return Dom.expect(scope.querySelector(selector), type, selector);
  }

  /** Every match for `selector`, each checked to be `type`. No match gives an empty list. */
  public static queryAll<Found extends Element>(
    selector: string,
    type: ElementClass<Found>,
    root: ParentNode | null = null,
  ): Found[] {
    let scope: ParentNode = document;
    if (root !== null) {
      scope = root;
    }
    const found: Found[] = [];
    let index = 0;
    for (const element of scope.querySelectorAll(selector)) {
      found.push(Dom.expect(element, type, `${selector} (match ${index})`));
      index += 1;
    }
    return found;
  }

  /** The nearest ancestor of `from` (or `from` itself) matching `selector`. */
  public static closest<Found extends Element>(
    from: Element,
    selector: string,
    type: ElementClass<Found>,
  ): Found {
    return Dom.expect(
      from.closest(selector),
      type,
      `closest ${selector} to ${Dom.describe(from)}`,
    );
  }

  /**
   * Shows the one child of `container` marked data-variant="<variant>" and
   * hides its other data-variant children; null hides them all. Lets markup
   * hold every fixed alternative (labels, status messages) while code only
   * picks one. Throws if no child has that variant.
   */
  public static showVariant(container: Element, variant: string | null): void {
    const options = container.querySelectorAll(":scope > [data-variant]");
    if (options.length === 0) {
      throw new Error(
        `[Aspen] ${Dom.describe(container)} has no data-variant children to choose from`,
      );
    }
    let found = false;
    for (const option of options) {
      const matches = option.getAttribute("data-variant") === variant;
      option.toggleAttribute("hidden", matches === false);
      if (matches === true) found = true;
    }
    if (variant !== null && found === false) {
      throw new Error(
        `[Aspen] ${Dom.describe(container)} has no child with data-variant="${variant}"`,
      );
    }
  }

  /** A data-* value that must be present: getData(el, "userId") reads data-user-id. */
  public static getData(
    element: HTMLElement | SVGElement,
    key: string,
  ): string {
    const value = element.dataset[key];
    if (value === undefined) {
      throw new Error(
        `[Aspen] Expected data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)} on ${Dom.describe(element)}, found none`,
      );
    }
    return value;
  }

  /**
   * A fresh copy of a <template>'s single top-level element, checked to be
   * `type`. Whitespace around the element is fine; a second element is not.
   */
  public static cloneTemplate<Found extends Element>(
    id: string,
    type: ElementClass<Found>,
    root: NonElementParentNode | null = null,
  ): Found {
    const template = Dom.getTemplate(id, root);
    if (template.content.childElementCount !== 1) {
      throw new Error(
        `[Aspen] Template #${id} must hold exactly one top-level element, found ${template.content.childElementCount}`,
      );
    }
    return Dom.expect(
      document.importNode(template.content, true).firstElementChild,
      type,
      `template #${id}`,
    );
  }

  // Private static methods

  private static expect<Found extends Element>(
    element: Element | null,
    type: ElementClass<Found>,
    where: string,
  ): Found {
    if (element === null) {
      throw new Error(
        `[Aspen] Expected ${type.name} at ${where}, found nothing`,
      );
    }
    if (element instanceof type === false) {
      throw new Error(
        `[Aspen] Expected ${type.name} at ${where}, found ${element.constructor.name}`,
      );
    }
    return element;
  }

  private static describe(element: Element): string {
    if (element.id !== "") return `#${element.id}`;
    return `<${element.tagName.toLowerCase()}>`;
  }
}

export type { ElementClass };
