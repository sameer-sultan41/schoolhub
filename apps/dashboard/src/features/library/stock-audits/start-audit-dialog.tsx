"use client";

import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { libraryStockAuditPath } from "@/config/paths";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { FILTER_ALL } from "@/lib/constants";
import { Services } from "@/services";
import { STOCK_AUDIT_ERROR_FIELDS } from "@/services/modules/library/stock-audits/stock-audits-constant";
import {
  buildStockAuditInput,
  defaultStockAuditFormValues,
} from "@/services/modules/library/stock-audits/stock-audits-helper";
import {
  stockAuditFormSchema,
  type StockAuditFormValues,
} from "@/services/modules/library/stock-audits/stock-audits.schema";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { useAuditReferences } from "./use-audit-references";

/** Starts an audit of a campus and a category, then opens it. Mounted only while open. */
export function StartAuditDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const references = useAuditReferences();

  const form = useForm<StockAuditFormValues>({
    resolver: zodResolver(stockAuditFormSchema),
    defaultValues: defaultStockAuditFormValues(),
  });
  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: StockAuditFormValues) =>
      Services.stockAudits.startAudit(buildStockAuditInput(values)),
    knownFields: STOCK_AUDIT_ERROR_FIELDS,
    onSuccess: (audit) => {
      invalidate();
      toast.success(t("stockAudits.start.started"));
      onOpenChange(false);
      router.push(libraryStockAuditPath(audit.id));
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("stockAudits.actions.start")}
      description={t("stockAudits.start.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("stockAudits.start.starting")}
      submitLabel={t("stockAudits.start.confirm")}
    >
      <FormSelectField
        form={form}
        name="campus_id"
        label={t("stockAudits.columns.campus")}
        placeholder={t("stockAudits.columns.campus")}
        options={references.campuses}
        emptyOption={{ value: FILTER_ALL, label: t("stockAudits.wholeSchool") }}
        description={t(
          references.isCampusError
            ? "copies.form.campusesLoadError"
            : "stockAudits.start.campusHint",
        )}
      />
      <FormSelectField
        form={form}
        name="book_category_id"
        label={t("stockAudits.columns.category")}
        placeholder={t("stockAudits.columns.category")}
        options={references.categories}
        emptyOption={{ value: FILTER_ALL, label: t("stockAudits.everyCategory") }}
        description={t(
          references.isCategoryError
            ? "categories.optionsLoadError"
            : "stockAudits.start.categoryHint",
        )}
      />
    </FormDialogLayout>
  );
}
