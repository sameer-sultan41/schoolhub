"use client";

import { useEffect, useRef } from "react";

/** `callback`, which does nothing once the component has gone. A dialog's close needs this: when a
 * late answer calls it, the parent may already have another dialog open. */
export function useWhileMounted<TArgs extends unknown[]>(
  callback: ((...args: TArgs) => void) | undefined,
): (...args: TArgs) => void {
  const isMounted = useRef(false);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  return (...args) => {
    if (isMounted.current) callback?.(...args);
  };
}
