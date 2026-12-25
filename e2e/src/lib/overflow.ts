import type { Locator, Page } from "@playwright/test";

/** How many pixels the page scrolls sideways; 0 when it fits. */
export function pageOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

/** How many pixels a dialog, or a scrolling part of it, is wider than its space. The page's own
 * width does not show this: a dialog is fixed over it. */
export function dialogOverflow(dialog: Locator): Promise<number> {
  return dialog.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const viewport = document.documentElement.clientWidth;
    const scrolling = [...element.querySelectorAll("*")].filter((child) =>
      ["auto", "scroll"].includes(getComputedStyle(child).overflowX),
    );
    return Math.max(
      Math.ceil(-box.left),
      Math.ceil(box.right - viewport),
      ...[element, ...scrolling].map((child) => child.scrollWidth - child.clientWidth),
    );
  });
}
