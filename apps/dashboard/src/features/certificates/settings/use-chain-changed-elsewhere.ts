"use client";

import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";

import type { CertificateSettingsFormValues } from "@/services/modules/certificates/certificates.schema";

type Chain = CertificateSettingsFormValues["default_approval_chain"];

const isSame = (a: Chain, b: Chain) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether the saved chain moved while the user was changing it, so that a save would replace
 * somebody else's. The dues rule needs no such check: it has two values, so two changes agree.
 */
export function useChainChangedElsewhere(
  form: UseFormReturn<CertificateSettingsFormValues>,
  savedChain: Chain,
): boolean {
  // The saved chain the user's own change started from.
  const [startedFrom, setStartedFrom] = useState(savedChain);
  const isChanged = Boolean(form.formState.dirtyFields.default_approval_chain);
  const hasMoved = !isSame(startedFrom, savedChain);
  if (!isChanged && hasMoved) setStartedFrom(savedChain);

  return isChanged && hasMoved && !isSame(form.getValues("default_approval_chain"), savedChain);
}
