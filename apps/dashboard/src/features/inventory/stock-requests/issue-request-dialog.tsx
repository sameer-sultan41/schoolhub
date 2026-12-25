"use client";

import { useMemo, useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type StockRequestRecord } from "@/services";
import {
  buildIssueInput,
  issueFormValues,
  lineQuantityField,
  mapRequestLineErrors,
} from "@/services/modules/inventory/stock-requests/stock-requests-helper";
import {
  createIssueFormSchema,
  type IssueFormValues,
} from "@/services/modules/inventory/stock-requests/stock-requests.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { ItemsGroup } from "./items-group";

export interface IssueRequestDialogProps {
  request: StockRequestRecord;
  onOpenChange: (open: boolean) => void;
}

/**
 * Hands over all or part of what a request is still owed. One key covers one attempt, so a retry
 * after a lost answer never issues the stock twice; a changed quantity is a new attempt.
 *
 * Mounting contract: mounted only while open, so every open starts from what is owed.
 */
export function IssueRequestDialog({ request, onOpenChange }: IssueRequestDialogProps) {
  const t = useTranslations("inventory.stockRequests");
  const tCommon = useTranslations("common");
  const quantity = useQuantity();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createIssueFormSchema({
        quantityInvalid: t("issue.quantityInvalid"),
        overOwed: t("issue.overOwed"),
        nothingToIssue: t("issue.nothingToIssue"),
      }),
    [t],
  );
  const [startValues] = useState(() => issueFormValues(request));
  const form = useForm<IssueFormValues>({
    resolver: zodResolver(schema),
    defaultValues: startValues,
  });
  const idempotencyKey = useIdempotencyKey(form);

  const hasFailedRef = useRef(false);
  function handleOpenChange(open: boolean) {
    // A failed issue may still have been stored: read again what is owed, as the next open starts
    // from the row with a new key and could issue the same stock twice.
    if (!open && hasFailedRef.current) invalidateInventory();
    onOpenChange(open);
  }

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: IssueFormValues) => {
      const input = buildIssueInput(values);
      try {
        return await Services.stockRequests.issueRequest(
          request.id,
          input,
          idempotencyKey.current(),
        );
      } catch (error) {
        throw mapRequestLineErrors(error, input.items, values.items);
      }
    },
    knownFields: startValues.items.map((_, index) => lineQuantityField(index)),
    onSuccess: (issued) => {
      idempotencyKey.clear();
      invalidateInventory();
      toast.success(t(issued.status === "issued" ? "issue.done" : "issue.donePart"));
      onOpenChange(false);
    },
    onError: () => {
      hasFailedRef.current = true;
      // Also here, for a dialog closed before the failure came back.
      invalidateInventory();
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={handleOpenChange}
      title={t("issue.title", { name: request.requested_by_staff_name })}
      description={t("issue.intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("issue.submitting")}
      submitLabel={t("issue.submit")}
    >
      <ItemsGroup form={form} label={t("lines.title")}>
        {startValues.items.map((line, index) => (
          <FormTextField
            key={line.item_id}
            form={form}
            name={lineQuantityField(index)}
            label={line.name}
            description={t("issue.owed", { quantity: quantity(line.owed, line.unit) })}
            inputMode="decimal"
            autoComplete="off"
          />
        ))}
      </ItemsGroup>
    </FormDialogLayout>
  );
}
