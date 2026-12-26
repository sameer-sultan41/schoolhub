"use client";

import { useCallback, useRef } from "react";

export interface DuplicateKeys {
  keyFor: (certificateId: string) => string;
  forget: (certificateId: string) => void;
}

/**
 * The `Idempotency-Key` of each certificate's duplicate, held above the dialog. A request whose
 * answer was lost may have made the duplicate, so opening the dialog again must send the same key.
 * The caller forgets a key once the server has answered for certain.
 */
export function useDuplicateKeys(): DuplicateKeys {
  const keysRef = useRef(new Map<string, string>());

  const keyFor = useCallback((certificateId: string) => {
    const key = keysRef.current.get(certificateId) ?? crypto.randomUUID();
    keysRef.current.set(certificateId, key);
    return key;
  }, []);
  const forget = useCallback((certificateId: string) => {
    keysRef.current.delete(certificateId);
  }, []);

  return { keyFor, forget };
}
