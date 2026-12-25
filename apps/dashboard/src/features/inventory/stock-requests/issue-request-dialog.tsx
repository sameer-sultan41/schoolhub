"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormTextField } from "@/components/form-text-field";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { LedgerFormLayout } from "@/features/inventory/shared/ledger-form-layout";
import { LookupStandIn } from "@/features/inventory/shared/lookup-stand-in";
import { useLedgerSubmit } from "@/features/inventory/shared/use-ledger-submit";
import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { queryKeys } from "@/lib/query-client";
import { Services, type StockRequestRecord } from "@/services";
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
  // A refetch may show nothing owed before the answer is in: the form stays to receive it.
  const [isSending, setIsSending] = useState(false);
  if (live.data && (isSending || issueFormValues(live.data).items.length > 0)) {
    return (
      <IssueForm request={live.data} onSendingChange={setIsSending} onOpenChange={onOpenChange} />
    );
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

interface IssueFormProps extends IssueRequestDialogProps {
  /** `true` from a send until it fails; a success closes the dialog. */
  onSendingChange: (isSending: boolean) => void;
}

function IssueForm({ request, onSendingChange, onOpenChange }: IssueFormProps) {
  const t = useTranslations("inventory.stockRequests");
  const quantity = useQuantity();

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
  const [isUnknown, setIsUnknown] = useState(false);
  const owedNow = new Map(request.items.map((line) => [line.item_id, owedQuantity(line)]));

  const submit = useLedgerSubmit({
    form,
    isUnknown,
    onUnknownChange: setIsUnknown,
    send: async (values: IssueFormValues, key) => {
      const input = buildIssueInput(values);
      onSendingChange(true);
      try {
        return await Services.stockRequests.issueRequest(request.id, input, key);
      } catch (error) {
        onSendingChange(false);
        throw mapRequestLineErrors(error, input.items, values.items);
      }
    },
    knownFields: startValues.items.map((_, index) => lineQuantityField(index)),
    onStored: (issued) => {
      toast.success(t(issued.status === "issued" ? "issue.done" : "issue.donePart"));
    },
    close: () => {
      onOpenChange(false);
    },
  });

  return (
    <LedgerFormLayout
      form={form}
      submit={submit}
      isUnknown={isUnknown}
      onOpenChange={onOpenChange}
      title={t("issue.title", { name: request.requested_by_staff_name })}
      description={t("issue.intro")}
      submitLabel={t("issue.submit")}
      submittingLabel={t("issue.submitting")}
    >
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
            readOnly={submit.isLocked}
          />
        ))}
      </ItemsGroup>
    </LedgerFormLayout>
  );
}
