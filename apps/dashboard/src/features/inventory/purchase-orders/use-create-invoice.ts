"use client";

import { useState } from "react";

import { isOutcomeUnknown } from "@/features/inventory/shared/is-outcome-unknown";
import { Services, type PurchaseInvoiceInput, type PurchaseInvoiceRecord } from "@/services";

export interface CreatedInvoice {
  saved: PurchaseInvoiceRecord;
  /** An earlier save, whose answer was lost, had recorded it. */
  isFound: boolean;
}

/**
 * Records an invoice at most once. The API takes no idempotency key here, so once an answer was
 * lost, the numbers sent so far are looked up among the order's invoices before anything else is
 * sent or a refusal is shown. A lookup that fails sends nothing.
 */
export function useCreateInvoice(orderId: string) {
  const [lostNumbers, setLostNumbers] = useState<readonly string[]>([]);

  async function find(numbers: readonly string[]): Promise<CreatedInvoice | undefined> {
    for (const number of numbers) {
      const saved = await Services.purchaseInvoices.findRecordedInvoice(orderId, number);
      if (saved) return { saved, isFound: true };
    }
    return undefined;
  }

  async function create(input: PurchaseInvoiceInput): Promise<CreatedInvoice> {
    const earlier = await find(lostNumbers);
    if (earlier) return earlier;
    try {
      const saved = await Services.purchaseInvoices.createInvoice(input);
      return { saved, isFound: false };
    } catch (error) {
      let suspects = lostNumbers;
      if (isOutcomeUnknown(error)) {
        suspects = [...lostNumbers, input.invoice_no];
        setLostNumbers(suspects);
      }
      const recorded = await find(suspects).catch(() => undefined);
      if (recorded) return recorded;
      throw error;
    }
  }

  return { create, hasLostAnswer: lostNumbers.length > 0 };
}
