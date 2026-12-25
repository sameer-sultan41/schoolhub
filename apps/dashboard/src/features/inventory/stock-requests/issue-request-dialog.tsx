"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { LookupStandIn } from "@/features/inventory/shared/lookup-stand-in";
import { isOutcomeUnknown } from "@/features/inventory/shared/outcome-unknown";
import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services, type StockRequestRecord } from "@/services";
import { STOCK_REQUESTS_RESOURCE } from "@/services/modules/inventory/stock-requests/stock-requests-constant";
import {
  buildIssueInput,
  issueFormValues,
  lineQuantityField,
  mapRequestLineErrors,
  owedQuantity,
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
 * Hands over all or part of what a request is still owed. What is owed is read on every open, never
 * taken from the row: after a lost answer the row may still show stock that was already issued.
 *
 * Mounting contract: mounted only while open.
 */
export function IssueRequestDialog({ request, onOpenChange }: IssueRequestDialogProps) {
  const t = useTranslations("inventory.stockRequests");
  const tCommon = useTranslations("common");
  // Its own cache entry on each open: the last one's answer may still be on its way.
  const [openId] = useState(() => crypto.randomUUID());
  const live = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, STOCK_REQUESTS_RESOURCE, {
      requestId: request.id,
      openId,
    }),
    queryFn: () => Services.stockRequests.fetchRequest(request.id),
    gcTime: 0,
  });
  if (live.data && issueFormValues(live.data).items.length > 0) {
    return <IssueForm request={live.data} onOpenChange={onOpenChange} />;
  }

  return (
    <ResponsiveDialog open onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="max-w-lg" closeLabel={tCommon("close")}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>
            {t("issue.title", { name: request.requested_by_staff_name })}
          </ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody>
          {live.data ? (
            <p className="text-sm text-muted-foreground">{t("issue.nothingOwed")}</p>
          ) : (
            <LookupStandIn
              label={t("lines.title")}
              loadError={t("issue.owedLoadError")}
              query={live}
            />
          )}
        </ResponsiveDialogBody>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/**
 * One key covers one attempt, so a retry after a lost answer never issues the stock twice. Until an
 * answer says what became of it the quantities stay as sent: changed ones would be a second issue
 * on top of one that may have gone through.
 */
function IssueForm({ request, onOpenChange }: IssueRequestDialogProps) {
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

  const [isUnknown, setIsUnknown] = useState(false);
  const owedNow = new Map(request.items.map((line) => [line.item_id, owedQuantity(line)]));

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
    onError: (error) => {
      // Only a refusal of these same quantities says that an earlier attempt was not stored.
      const isRefused = error instanceof ApiError && error.isValidation;
      setIsUnknown((wasUnknown) => isOutcomeUnknown(error) || (wasUnknown && !isRefused));
      invalidateInventory();
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("issue.title", { name: request.requested_by_staff_name })}
      description={t("issue.intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("issue.submitting")}
      submitLabel={isUnknown ? tCommon("retry") : t("issue.submit")}
      closeDisabled={isPending}
    >
      {isUnknown && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{t("issue.outcomeUnknown")}</AlertDescription>
        </Alert>
      )}
      <ItemsGroup form={form} label={t("lines.title")}>
        {startValues.items.map((line, index) => (
          <FormTextField
            key={line.item_id}
            form={form}
            name={lineQuantityField(index)}
            label={line.name}
            description={t("issue.owed", {
              quantity: quantity(owedNow.get(line.item_id) ?? line.owed, line.unit),
            })}
            inputMode="decimal"
            autoComplete="off"
            readOnly={isUnknown}
          />
        ))}
      </ItemsGroup>
    </FormDialogLayout>
  );
}
