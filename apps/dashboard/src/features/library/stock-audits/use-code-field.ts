"use client";

import { useRef } from "react";

/** The scan field, shared by the page's parts: each gives it the focus back after an action, so
 * the next scan is typed there and nowhere else. */
export function useCodeField() {
  const inputRef = useRef<HTMLInputElement>(null);

  /** The page stays where it is: the action may be far below the field. */
  function focusField() {
    inputRef.current?.focus({ preventScroll: true });
  }

  /** Puts a refused code back, selected, unless another was typed since. */
  function returnCode(code: string) {
    const input = inputRef.current;
    if (!input || input.value !== "") return;
    input.value = code;
    input.select();
  }

  return { inputRef, focusField, returnCode };
}

export type CodeField = ReturnType<typeof useCodeField>;
