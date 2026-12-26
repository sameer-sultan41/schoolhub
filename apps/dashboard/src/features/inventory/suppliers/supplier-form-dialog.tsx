"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { enumLabel } from "@/lib/enum-label";
import { Services, type SupplierRecord } from "@/services";
import {
  SUPPLIER_CONTACT_PERSON_MAX,
  SUPPLIER_EMAIL_MAX,
  SUPPLIER_ERROR_FIELDS,
  SUPPLIER_NAME_MAX,
  SUPPLIER_PHONE_MAX,
  SUPPLIER_TAGS,
  SUPPLIER_TAX_NO_MAX,
} from "@/services/modules/inventory/suppliers/suppliers-constant";
import {
  buildSupplierInput,
  buildSupplierUpdateInput,
  defaultSupplierFormValues,
  recordToSupplierFormValues,
} from "@/services/modules/inventory/suppliers/suppliers-helper";
import {
  createSupplierFormSchema,
  type SupplierFormValues,
} from "@/services/modules/inventory/suppliers/suppliers.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { SUPPLIER_TAG_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { ChecklistField } from "@/features/inventory/shared/checklist-field";
import { useFreshForm } from "@/features/inventory/shared/use-fresh-form";

export interface SupplierFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The live supplier to edit; omitted to add one. */
  record?: SupplierRecord;
}

/**
 * Adds a supplier, or edits one and sends only what was changed here. A refetch while it is open
 * updates an untouched form and leaves a touched one alone. A server error naming a field (a name
 * already taken) shows under it; any other is the form's message.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function SupplierFormDialog({ open, onOpenChange, record }: SupplierFormDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createSupplierFormSchema({
        required: tCommon("requiredField"),
        tooLong: t("form.tooLong"),
        emailInvalid: t("suppliers.form.emailInvalid"),
      }),
    [t, tCommon],
  );
  const form = useForm<SupplierFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record ? recordToSupplierFormValues(record) : defaultSupplierFormValues(),
  });

  useFreshForm({ form, record, toValues: recordToSupplierFormValues });
  const { isDirty, defaultValues } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: SupplierFormValues) =>
      record
        ? Services.suppliers.updateSupplier(
            record.id,
            // Against what the form started from, so another user's edit since is not undone.
            buildSupplierUpdateInput(values, {
              ...recordToSupplierFormValues(record),
              ...defaultValues,
              categories: SUPPLIER_TAGS.filter((tag) => defaultValues?.categories?.includes(tag)),
            }),
          )
        : Services.suppliers.createSupplier(buildSupplierInput(values)),
    knownFields: SUPPLIER_ERROR_FIELDS,
    onSuccess: () => {
      invalidateInventory();
      toast.success(t("suppliers.saved"));
    },
    close: () => {
      onOpenChange(false);
    },
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t(record ? "suppliers.form.editTitle" : "suppliers.form.createTitle")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={record !== undefined && !isDirty}
    >
      <FormTextField
        form={form}
        name="name"
        label={t("suppliers.form.name")}
        maxLength={SUPPLIER_NAME_MAX}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="contact_person"
          label={t("suppliers.form.contactPerson")}
          maxLength={SUPPLIER_CONTACT_PERSON_MAX}
        />
        <FormTextField
          form={form}
          name="phone"
          type="tel"
          label={t("suppliers.form.phone")}
          maxLength={SUPPLIER_PHONE_MAX}
        />
        <FormTextField
          form={form}
          name="email"
          type="email"
          label={t("suppliers.form.email")}
          maxLength={SUPPLIER_EMAIL_MAX}
        />
        <FormTextField
          form={form}
          name="tax_no"
          label={t("suppliers.form.taxNo")}
          maxLength={SUPPLIER_TAX_NO_MAX}
        />
      </div>
      <FormField
        control={form.control}
        name="address"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("suppliers.form.address")}</FormLabel>
            <FormControl>
              <Textarea rows={2} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <ChecklistField
        form={form}
        name="categories"
        label={t("suppliers.form.categories")}
        options={SUPPLIER_TAGS.map((tag) => ({
          id: tag,
          name: enumLabel(t, SUPPLIER_TAG_LABEL_KEY, tag),
        }))}
      />
    </FormDialogLayout>
  );
}
