"use client";

import { useState } from "react";

/** Returns the focus to the control that opened a dialog with no Radix trigger. For a component
 * mounted only while its dialog is open. */
export function useOpenerFocus(): () => void {
  const [opener] = useState(() => document.activeElement);

  return () => {
    if (opener instanceof HTMLElement) opener.focus();
  };
}
