"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch, type Path } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { LoadErrorCard } from "@/components/load-error-card";
import { TypedField } from "@/features/certificates/documents/typed-value-fields";
import { useTemplateLocaleLabel } from "@/features/certificates/templates/template-labels";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { Services } from "@/services";
import { CERTIFICATE_DOCUMENT_LIMITS as LIMITS } from "@/services/modules/certificate-documents/certificate-documents-constant";
import { toManualValues } from "@/services/modules/certificate-documents/certificate-documents-helper";
import { toRequestBody } from "@/services/modules/my-certificates/my-certificates-helper";
import {
  createMyCertificateRequestSchema,
  type MyCertificateRequestValues,
} from "@/services/modules/my-certificates/my-certificates.schema";
import { useCertificateOptions, useInvalidateChildCertificates } from "./use-child-certificates";

export interface RequestCertificateDialogProps {
  studentId: string;
  onClose: () => void;
}

/** Asks for one of the certificates the school offers, with the fields it lets a family fill in.
 * The office completes the rest. Mounted only while open. */
export function RequestCertificateDialog({ studentId, onClose }: RequestCertificateDialogProps) {
  const t = useTranslations("portal.certificates.request");
  const tCommon = useTranslations("common");
  const localeLabel = useTemplateLocaleLabel();
  const invalidate = useInvalidateChildCertificates();
  const optionsQuery = useCertificateOptions(studentId);
  const options = optionsQuery.data;
  const failedToLoad = optionsQuery.isError && !options;

  const schema = useMemo(
    () => createMyCertificateRequestSchema({ required: tCommon("requiredField") }, options ?? []),
    [tCommon, options],
  );
  const form = useForm<MyCertificateRequestValues>({
    resolver: zodResolver(schema),
    defaultValues: { template_id: "", purpose: "", manual: {} },
  });
  const templateId = useWatch({ control: form.control, name: "template_id" });
  const option = options?.find(({ id }) => id === templateId);

  /** Reads what is on offer again, and drops the pick if the school has withdrawn it. */
  async function reloadOptions() {
    const { data } = await optionsQuery.refetch();
    if (data && !data.some(({ id }) => id === form.getValues("template_id"))) {
      form.setValue("template_id", "");
    }
  }

  const { handleSubmit, formError, clearFormError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: MyCertificateRequestValues) =>
      Services.myCertificates.requestMyCertificate(toRequestBody(studentId, values)),
    knownFields: [
      "template_id",
      ...(option ? ["purpose", ...option.fields_to_fill.map(({ key }) => key)] : []),
    ],
    onSuccess: () => {
      invalidate();
      toast.success(t("done"));
      onClose();
    },
    onError: () => {
      invalidate();
      void reloadOptions();
    },
    fallbackMessage: t("failed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      description={t("description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("submitting")}
      submitLabel={t("submit")}
      holdOpenWhilePending
      submitDisabled={!options?.length}
    >
      {failedToLoad ? (
        <LoadErrorCard
          message={t("optionsFailed")}
          onRetry={() => {
            void optionsQuery.refetch();
          }}
        />
      ) : (
        <FormSelectField
          form={form}
          name="template_id"
          label={t("certificate")}
          placeholder={options ? t("certificatePlaceholder") : tCommon("loading")}
          disabled={!options?.length}
          options={(options ?? []).map(({ id, name, locale }) => ({
            id,
            name: locale ? t("inLanguage", { name, language: localeLabel(locale) }) : name,
          }))}
          description={options?.length === 0 ? t("noOptions") : undefined}
          onPick={(id) => {
            const picked = options?.find((candidate) => candidate.id === id);
            if (!picked) return;
            clearFormError();
            form.clearErrors();
            form.setValue("manual", toManualValues(picked.fields_to_fill));
          }}
        />
      )}
      {option && (
        <>
          {option.fields_to_fill.map(({ key, label, required }) => (
            <TypedField
              key={key}
              form={form}
              name={key as Path<MyCertificateRequestValues>}
              label={label}
              required={required}
              maxLength={LIMITS.manual}
            />
          ))}
          <TypedField
            form={form}
            name="purpose"
            label={t("purpose")}
            required={option.purpose_required}
            maxLength={LIMITS.purpose}
            hint={t("purposeHint")}
          />
        </>
      )}
    </FormDialogLayout>
  );
}
