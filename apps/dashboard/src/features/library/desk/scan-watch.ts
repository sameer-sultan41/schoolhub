/** Keys further apart than this belong to different codes: a scanner types far faster. */
const CODE_PAUSE_MS = 1000;

/** What Android and input methods report instead of the character typed. */
const UNNAMED_KEYS: readonly string[] = ["Unidentified", "Process"];

/** The code being typed: the box its last key landed in, `null` when that key was lost. */
interface TypedCode {
  box: HTMLInputElement | null;
  /** Whether the desk already said this code was lost. */
  isTold: boolean;
  at: number;
}

export interface ScanWatch {
  /** Starts listening to the desk's keys. Returns how to stop. */
  attach: (desk: HTMLElement) => () => void;
  /** Whether a part of the desk may take the focus: not from another part the user went to, nor
   * from a text field elsewhere on the page. `own` is the form asking, when it is still there. */
  mayTakeFocus: (own?: HTMLFormElement | null) => boolean;
  /** Whether the box holds the end of a cut code. Asking refuses it: the caller empties the box. */
  refusesCutCode: (box: HTMLInputElement | null) => boolean;
  /** A whole code is being acted on: the box takes no keys until the returned function runs. */
  begin: (box: HTMLInputElement | null) => () => void;
}

export interface ScanWatchOptions {
  /** A code was lost, whole or in part, and must be scanned again. */
  onMissed: () => void;
  /** A whole code was accepted. */
  onAccepted: () => void;
}

/** Whether the key types a character. AltGr does, though Windows reports it as Ctrl with Alt. */
function isCharacter(event: KeyboardEvent): boolean {
  const isShortcut = event.metaKey || (event.ctrlKey && !event.getModifierState("AltGraph"));
  return !isShortcut && (event.key.length === 1 || UNNAMED_KEYS.includes(event.key));
}

/** Alt types a character on some keyboards and is a shortcut on others. */
function mayBeAltShortcut(event: KeyboardEvent): boolean {
  return event.altKey && !event.getModifierState("AltGraph");
}

function isTextField(element: Element | null): boolean {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return true;
  return element instanceof HTMLElement && element.isContentEditable;
}

/** Whether the next character starts the box's text afresh. */
function startsText({ value, selectionStart, selectionEnd }: HTMLInputElement): boolean {
  return value === "" || (selectionStart === 0 && selectionEnd === value.length);
}

/**
 * Follows every key typed at the desk, so a code is only acted on whole. A scanner types into
 * whatever has the focus and never looks: keys are lost while a box waits for an answer, or while
 * no box has the focus, and the rest of that code can then land in a box and look like a short one.
 * Keys typed elsewhere on the page are only noted, never stopped.
 */
export function createScanWatch({ onMissed, onAccepted }: ScanWatchOptions): ScanWatch {
  const busyBoxes = new Set<EventTarget>();
  const cutBoxes = new WeakSet<HTMLInputElement>();
  let desk: HTMLElement | null = null;
  let code: TypedCode | null = null;

  function openBox(target: EventTarget | null): HTMLInputElement | null {
    if (!(target instanceof HTMLInputElement)) return null;
    return target.readOnly || busyBoxes.has(target) ? null : target;
  }

  function handleKeyDown(event: KeyboardEvent) {
    const { target, key, timeStamp } = event;
    const isOnDesk = target === document.body || (target instanceof Node && desk?.contains(target));
    const running = code !== null && timeStamp - code.at < CODE_PAUSE_MS ? code : null;

    if (key === "Enter" || key === "Tab") {
      code = null;
      // The end of a lost code must not submit a box or press a button.
      if (key === "Enter" && isOnDesk && running && running.box !== target) event.preventDefault();
      return;
    }
    if (!isCharacter(event)) return;

    const box = isOnDesk ? openBox(target) : null;
    if (box === null) {
      // On its own, a space presses a button or chooses a radio.
      if (key === " " && !running) return;
      let isTold = running?.isTold === true;
      if (isOnDesk && !mayBeAltShortcut(event)) {
        event.preventDefault();
        if (!isTold) onMissed();
        isTold = true;
      }
      code = { box, isTold, at: timeStamp };
      return;
    }
    if (running && running.box !== box) {
      cutBoxes.add(box);
    } else if (startsText(box)) {
      cutBoxes.delete(box);
    }
    code = { box, isTold: false, at: timeStamp };
  }

  return {
    attach(element) {
      desk = element;
      document.addEventListener("keydown", handleKeyDown, true);
      return () => {
        desk = null;
        document.removeEventListener("keydown", handleKeyDown, true);
      };
    },
    mayTakeFocus(own) {
      const active = document.activeElement;
      if (desk?.contains(active)) return own?.contains(active) === true;
      return !isTextField(active);
    },
    refusesCutCode(box) {
      if (box === null || !cutBoxes.delete(box)) return false;
      onMissed();
      return true;
    },
    begin(box) {
      onAccepted();
      if (box === null) return () => undefined;
      busyBoxes.add(box);
      return () => {
        busyBoxes.delete(box);
      };
    },
  };
}
