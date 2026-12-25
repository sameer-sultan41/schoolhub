"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { Paths } from "@/config/paths";
import { useAssetCategories } from "@/features/inventory/categories/use-asset-categories";
import { CampusField } from "@/features/inventory/shared/campus-field";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { hasPermission } from "@/lib/permissions";
import { Services } from "@/services";
import { parentOptions } from "@/services/modules/inventory/asset-categories/asset-categories-helper";
import {
  EVERY_CATEGORY_OPTION,
  STOCK_AUDIT_ERROR_FIELDS,
} from "@/services/modules/inventory/stock-audits/stock-audits-constant";
import { buildStartAuditInput } from "@/services/modules/inventory/stock-audits/stock-audits-helper";
import {
  createStartAuditFormSchema,
  type StartAuditFormValues,
} from "@/services/modules/inventory/stock-audits/stock-audits.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export interface StartAuditDialogProps {
  onOpenChange: (open: boolean) => void;
}

/** Starts a count of one campus, or of one category there, and opens its sheet. Mounted only
 * while open, so every open is a fresh form. */
export function StartAuditDialog({ onOpenChange }: StartAuditDialogProps) {
  const t = useTranslations("inventory.stockAudits");
  const tAssets = useTranslations("inventory.assets");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const { data: user } = useCurrentUser();
  const canReadCategories = hasPermission(user, "inventory.asset-category.view");
  const categories = useAssetCategories({ enabled: canReadCategories });

  const schema = useMemo(
    () => createStartAuditFormSchema({ required: tCommon("requiredField") }),
    [tCommon],
  );
  const form = useForm<StartAuditFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { campus_id: "", asset_category_id: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: StartAuditFormValues) =>
      Services.inventoryStockAudits.startAudit(buildStartAuditInput(values)),
    knownFields: canReadCategories ? STOCK_AUDIT_ERROR_FIELDS : ["campus_id"],
    onSuccess: () => {
      invalidateInventory();
      toast.success(t("start.done"));
    },
    close: (audit) => {
      onOpenChange(false);
      router.push(Paths.INVENTORY_STOCK_AUDIT(audit.id));
    },
    // The write may be stored although its answer was lost.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("start.title")}
      description={t("start.intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("start.submit")}
    >
      <CampusField form={form} name="campus_id" />
      <LookupGate
        label={t("columns.category")}
        canRead={canReadCategories}
        noAccess={tAssets("lookups.category.noAccess")}
        loadError={tAssets("lookups.category.loadError")}
        query={categories}
      >
        <FormSelectField
          form={form}
          name="asset_category_id"
          label={t("columns.category")}
          placeholder={t("everyCategory")}
          emptyOption={{ value: EVERY_CATEGORY_OPTION, label: t("everyCategory") }}
          options={parentOptions(categories.data?.items ?? [])}
          description={
            categories.data?.isTruncated
              ? t("start.categoriesTruncated", { count: categories.data.items.length })
              : undefined
          }
        />
      </LookupGate>
    </FormDialogLayout>
  );
}
