import "@testing-library/jest-dom";

import { matchesForWidth } from "./src/test-viewport";

// Required by lib/env.ts's schema; only set in .env.local (gitignored, and Next skips
// .env.local under NODE_ENV=test anyway), so every test run needs its own default.
process.env.API_BASE_URL ??= "https://api.test.invalid/api/v1";
process.env.PLATFORM_DOMAIN ??= "schoolhub.test";

// jsdom has no `fetch`, and `@/lib/auth` builds its API clients at import, binding
// `globalThis.fetch` then. A test that imports the real module (for `accessTokenStore`) and
// mocks the network at `@/services` would otherwise fail to load. The stand-in refuses every
// call, so a test that reaches the network by mistake fails loudly instead of passing.
globalThis.fetch ??= () =>
  Promise.reject(new Error("No network in unit tests: mock the service or the client."));

// Guarded throughout: this setup file runs for EVERY test file regardless of its own
// testEnvironment, and a file using `@jest-environment node` (proxy/route-handler tests
// needing the real Request/Response globals) has no `window` at all — referencing it
// unconditionally crashes those files.
if (typeof window !== "undefined") {
  // jsdom has no matchMedia implementation; @schoolhub/ui's Sidebar (via use-mobile,
  // 768px max-width) and use-is-desktop-shell (1024px min-width) both call it
  // unconditionally on mount. A blanket `matches: false` for every query was correct
  // when only one direction of query existed, but a min-width query and a max-width
  // query mean opposite things for the same boolean — `matchesForWidth` answers each
  // query against one simulated viewport instead, so both hooks agree on the same
  // "which breakpoint band is this" default. 1280px here (desktop) — tests that need
  // the mobile branch override this for that one call (see test-utils.tsx's
  // setMatchesMobile, which uses the same width-matching logic against 375px).
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: jest.fn().mockImplementation((query: string) => ({
      matches: matchesForWidth(query, 1280),
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });

  // jsdom implements neither the Pointer Events capture API nor scrollIntoView.
  // Radix's Select (and other primitives built on @radix-ui/react-use-pointer-*)
  // call element.hasPointerCapture/scrollIntoView unconditionally on open/select,
  // so any test that interacts with one throws "target.hasPointerCapture is not
  // a function" without these. Documented jsdom gap, not a real assertion to make.
  window.HTMLElement.prototype.hasPointerCapture ??= () => false;
  window.HTMLElement.prototype.setPointerCapture ??= () => undefined;
  window.HTMLElement.prototype.releasePointerCapture ??= () => undefined;
  window.HTMLElement.prototype.scrollIntoView ??= () => undefined;

  // jsdom's `Blob` has no `arrayBuffer()`, which every browser has.
  window.Blob.prototype.arrayBuffer ??= function (this: Blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        resolve(reader.result as ArrayBuffer);
      };
      reader.onerror = () => {
        reject(new Error("The file could not be read."));
      };
      reader.readAsArrayBuffer(this);
    });
  };

  // Recharts sizes every chart from ResizeObserver plus getBoundingClientRect, and jsdom
  // has neither (the first is absent, the second always returns zeroes). A chart in a
  // zero-size container renders no marks at all, so without these a chart test fails for
  // a reason that has nothing to do with the chart. This is a jsdom gap, not an assertion.
  globalThis.ResizeObserver ??= class {
    observe() {
      // No layout in jsdom, so nothing to report.
    }
    unobserve() {
      // See observe().
    }
    disconnect() {
      // See observe().
    }
  };

  window.HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    // Recharts takes the legend's height off the plot's: one as tall as the chart leaves no marks.
    const height = this.classList.contains("recharts-legend-wrapper") ? 24 : 320;
    return {
      width: 640,
      height,
      top: 0,
      left: 0,
      bottom: height,
      right: 640,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  };

  // jsdom's getComputedStyle() leaves `transform` `undefined` for an element with no
  // transform rule applied, where a real browser always returns at least the string
  // "none". vaul's own getTranslate() (its Drawer.Handle release-drag bookkeeping —
  // see drawer.tsx's own comment on why DrawerContent renders the real Handle, not a
  // lookalike div) unconditionally calls `.match()` on that value, so any pointerup
  // inside a Drawer with a visible handle throws "Cannot read properties of undefined
  // (reading 'match')" without this. Patches the one own property on the real
  // returned CSSStyleDeclaration instead of wrapping it in a Proxy — a Proxy's
  // `receiver` breaks any method on the object that relies on an internal slot
  // matching the real instance (e.g. `getPropertyValue`), which a blanket wrap would
  // silently break for every OTHER caller of getComputedStyle in every other test.
  const nativeGetComputedStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = ((elt: Element, pseudoElt?: string | null) => {
    const style = nativeGetComputedStyle(elt, pseudoElt);
    if (!style.transform) {
      try {
        Object.defineProperty(style, "transform", { value: "none", configurable: true });
      } catch {
        // Some CSSStyleDeclaration implementations don't allow redefining an
        // accessor-only own property — leave it be if so; worst case is the
        // original (already-reproduced) jsdom gap, not a new failure.
      }
    }
    return style;
  }) as typeof window.getComputedStyle;
}
