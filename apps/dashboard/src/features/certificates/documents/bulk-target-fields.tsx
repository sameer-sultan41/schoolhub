"use client";

import { useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { useClasses, useDepartments, useSections } from "@/hooks/use-reference-data";
import { CERTIFICATE_BULK_TARGETS } from "@/services/modules/certificate-documents/certificate-documents-constant";
import type { CertificateBulkFormValues } from "@/services/modules/certificate-documents/certificate-documents.schema";
import type { BulkSubject } from "./bulk-prepare-result";
import { PeopleField } from "./people-field";

export interface BulkTargetFieldsProps {
  form: UseFormReturn<CertificateBulkFormValues>;
  subject: BulkSubject;
}

/** Whom to prepare for: one group, or people picked one by one. */
export function BulkTargetFields({ form, subject }: BulkTargetFieldsProps) {
  const t = useTranslations("certificates.documents.bulkPrepare");
  const target = useWatch({ control: form.control, name: "target" });
  const classId = useWatch({ control: form.control, name: "class_id" });
  const picksClass = target === "class_id" || target === "section_id";
  const classes = useClasses({ isActive: true, enabled: picksClass });
  const sections = useSections(target === "section_id" ? classId : "", { isActive: true });
  const departments = useDepartments({ enabled: target === "department_id" });

  return (
    <>
      <FormSelectField
        form={form}
        name="target"
        label={t("target")}
        placeholder={t("target")}
        options={CERTIFICATE_BULK_TARGETS[subject].map((id) => ({ id, name: t(`targets.${id}`) }))}
        onPick={() => {
          form.clearErrors();
        }}
      />
      {picksClass && (
        <FormSelectField
          form={form}
          name="class_id"
          label={t("class")}
          placeholder={t("chooseClass")}
          options={classes.data ?? []}
          disabled={classes.isPending}
          description={classes.isError ? t("optionsFailed") : undefined}
          onPick={() => {
            form.setValue("section_id", "");
          }}
        />
      )}
      {target === "section_id" && (
        <FormSelectField
          form={form}
          name="section_id"
          label={t("section")}
          placeholder={t("chooseSection")}
          options={sections.data ?? []}
          disabled={classId === "" || sections.isPending}
          description={sections.isError ? t("optionsFailed") : undefined}
        />
      )}
      {target === "department_id" && (
        <FormSelectField
          form={form}
          name="department_id"
          label={t("department")}
          placeholder={t("chooseDepartment")}
          options={departments.data ?? []}
          disabled={departments.isPending}
          description={departments.isError ? t("optionsFailed") : undefined}
        />
      )}
      {target === "student_ids" && (
        <PeopleField form={form} name="student_ids" label={t("students")} />
      )}
      {target === "staff_ids" && <PeopleField form={form} name="staff_ids" label={t("staff")} />}
    </>
  );
}
