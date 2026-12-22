"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { GENDER_VALUES, RELATIONSHIP_VALUES } from "@schoolhub/types";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useCampuses, useSections } from "@/hooks/use-reference-data";
import { todayIsoDate } from "@/lib/helpers";
import { ApiError, Services } from "@/services";
import type { AdmissionDecisionRow, ApplicationDetailRecord, GuardianCandidate } from "@/services";
import {
  ALREADY_ENROLLED_CODE,
  DUPLICATE_STUDENT_CODE,
  NEW_GUARDIAN_CHOICE,
} from "@/services/modules/admissions/decisions/decisions-constant";
import {
  buildEnrollInput,
  splitApplicantName,
  treatAsDone,
} from "@/services/modules/admissions/decisions/decisions-helper";
import {
  createEnrollSchema,
  type EnrollValues,
} from "@/services/modules/admissions/decisions/decisions.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface EnrollFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  decision: AdmissionDecisionRow;
  application: ApplicationDetailRecord;
  /** The campus the application or its campaign fixes; `""` asks the user to pick one. */
  fixedCampusId: string;
  candidates: readonly GuardianCandidate[];
  onEnrolled: (studentName: string) => void;
}

const KNOWN_FIELDS = [
  "first_name",
  "last_name",
  "gender",
  "campus_id",
  "section_id",
  "admission_date",
  "roll_number",
  "guardian_id",
  "relationship",
  "duplicate_override_reason",
] as const;

/** The enroll form: the student's details prefilled from the application, an explicit choice of
 * an existing guardian or a new one (never defaulted), and the relationship. */
export function EnrollForm({
  open,
  onOpenChange,
  decision,
  application,
  fixedCampusId,
  candidates,
  onEnrolled,
}: EnrollFormProps) {
  const t = useTranslations("admissions.decisions.enroll");
  const tGender = useTranslations("admissions.applications.gender");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const [needsDuplicateReason, setNeedsDuplicateReason] = useState(false);
  const campusRequired = fixedCampusId === "";
  const schema = useMemo(
    () => createEnrollSchema(messages, { campusRequired }),
    [messages, campusRequired],
  );
  const guardianName = splitApplicantName(application.guardian_name);
  const form = useForm<EnrollValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      ...splitApplicantName(application.applicant_name),
      gender: GENDER_VALUES.find((v) => v === application.applicant_gender) ?? "",
      campus_id: "",
      section_id: "",
      admission_date: todayIsoDate(),
      roll_number: "",
      guardian_choice: "",
      relationship: "",
      new_guardian_first_name: guardianName.first_name,
      new_guardian_last_name: guardianName.last_name,
      new_guardian_phone: application.guardian_phone,
      new_guardian_email: application.guardian_email ?? "",
      duplicate_override_reason: "",
    },
  });
  const [guardianChoice, pickedCampus] = useWatch({
    control: form.control,
    name: ["guardian_choice", "campus_id"],
  });
  const campusId = fixedCampusId || pickedCampus;

  const campuses = useCampuses({ isActive: true, enabled: campusRequired });
  const sections = useSections(application.class_id, { isActive: true });
  const sectionOptions = useMemo(
    () =>
      (sections.data ?? [])
        .filter((section) => campusId === "" || section.campus_id === campusId)
        .map((section) => ({ id: section.id, name: section.name })),
    [sections.data, campusId],
  );
  const genderOptions = GENDER_VALUES.map((id) => ({ id, name: tGender(id) }));
  const relationshipOptions = RELATIONSHIP_VALUES.map((id) => ({
    id,
    name: t(`relationships.${id}`),
  }));
  const guardianOptions = [
    ...candidates.map((candidate) => ({
      id: candidate.id,
      name: t("candidate", {
        name: `${candidate.first_name} ${candidate.last_name}`.trim(),
        phone: candidate.phone,
        count: candidate.children_count,
      }),
    })),
    { id: NEW_GUARDIAN_CHOICE, name: t("newGuardian") },
  ];

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: EnrollValues) =>
      treatAsDone(
        Services.admissionDecisions.enrollApplicant(
          decision.id,
          buildEnrollInput({ ...values, campus_id: fixedCampusId || values.campus_id }),
        ),
        ALREADY_ENROLLED_CODE,
      ),
    knownFields: KNOWN_FIELDS,
    onSuccess: (_result, values) => {
      invalidateAdmissions();
      const name = `${values.first_name} ${values.last_name}`.trim();
      toast.success(t("done", { name }));
      onEnrolled(name);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === DUPLICATE_STUDENT_CODE) {
        setNeedsDuplicateReason(true);
      }
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("title", { name: application.applicant_name })}
      description={t("description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("submitting")}
      submitLabel={t("submit")}
    >
      <FormTextField form={form} name="first_name" label={t("firstName")} />
      <FormTextField form={form} name="last_name" label={t("lastName")} />
      <FormSelectField
        form={form}
        name="gender"
        label={t("gender")}
        placeholder={t("selectGender")}
        options={genderOptions}
      />
      {campusRequired && (
        <FormSelectField
          form={form}
          name="campus_id"
          label={t("campus")}
          placeholder={t("selectCampus")}
          options={campuses.data ?? []}
          onPick={() => {
            form.setValue("section_id", "");
          }}
        />
      )}
      <FormSelectField
        form={form}
        name="section_id"
        label={t("section")}
        placeholder={t("selectSection")}
        options={sectionOptions}
      />
      <FormTextField form={form} name="admission_date" type="date" label={t("admissionDate")} />
      <FormTextField form={form} name="roll_number" label={t("rollNumber")} />
      <FormSelectField
        form={form}
        name="guardian_choice"
        label={t("guardian")}
        placeholder={t("selectGuardian")}
        options={guardianOptions}
      />
      {guardianChoice === NEW_GUARDIAN_CHOICE && (
        <>
          <FormTextField form={form} name="new_guardian_first_name" label={t("newFirstName")} />
          <FormTextField form={form} name="new_guardian_last_name" label={t("newLastName")} />
          <FormTextField form={form} name="new_guardian_phone" type="tel" label={t("newPhone")} />
          <FormTextField form={form} name="new_guardian_email" type="email" label={t("newEmail")} />
        </>
      )}
      <FormSelectField
        form={form}
        name="relationship"
        label={t("relationship")}
        placeholder={t("selectRelationship")}
        options={relationshipOptions}
      />
      {needsDuplicateReason && (
        <>
          <p className="text-sm text-muted-foreground">{t("duplicateHint")}</p>
          <FormTextField
            form={form}
            name="duplicate_override_reason"
            label={t("duplicateReason")}
          />
        </>
      )}
    </FormDialogLayout>
  );
}
