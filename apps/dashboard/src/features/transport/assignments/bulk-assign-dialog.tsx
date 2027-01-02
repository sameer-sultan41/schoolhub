"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useWatch } from "react-hook-form";
import { Alert } from "@schoolhub/ui";

import { FilterSelect } from "@/components/filter-select";
import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSwitchField } from "@/components/form-switch-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useClasses, useSections } from "@/hooks/use-reference-data";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type BulkAssignResult } from "@/services";
import { STUDENTS_QUERY_MODULE } from "@/services/modules/students/students-constant";
import {
  BULK_ASSIGN_MAX,
  RIDE_ERROR_FIELDS,
} from "@/services/modules/transport/assignments/assignments-constant";
import { buildAssignInput } from "@/services/modules/transport/assignments/assignments-helper";
import type { RideFormValues } from "@/services/modules/transport/assignments/assignments.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { BulkAssignResults } from "./bulk-assign-results";
import { BulkStudentsField } from "./bulk-students-field";
import { RideFields } from "./ride-fields";
import { SessionField } from "./session-field";
import { useApprovalSetting } from "./use-approval-setting";
import { useRideForm } from "./use-ride-form";

export interface BulkAssignDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Puts up to 100 students of a class on one route, then shows what happened to each. Mounted
 * only while open. */
export function BulkAssignDialog({ open, onOpenChange }: BulkAssignDialogProps) {
  const t = useTranslations("transport.bulk");
  const tRide = useTranslations("transport.ride");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const needsApproval = useApprovalSetting();
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [results, setResults] = useState<BulkAssignResult[] | null>(null);
  const form = useRideForm();
  const sessionId = useWatch({ control: form.control, name: "academic_session_id" });

  const classes = useClasses({ isActive: true });
  const sections = useSections(classId, { isActive: true });
  const placesError = classes.error ?? sections.error;
  const studentsQuery = {
    page: 1,
    pageSize: BULK_ASSIGN_MAX,
    ordering: "first_name",
    status: "active",
    academicSessionId: sessionId,
    classId,
    sectionId: sectionId || undefined,
  };
  const students = useQuery({
    queryKey: queryKeys.list(STUDENTS_QUERY_MODULE, "transport-bulk", studentsQuery),
    queryFn: () => Services.students.fetchStudentsPage(studentsQuery),
    enabled: classId !== "" && sessionId !== "",
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: RideFormValues) =>
      Services.transportAssignments.bulkAssignTransport({
        ...buildAssignInput(values),
        student_ids: values.student_ids,
      }),
    knownFields: RIDE_ERROR_FIELDS,
    onSuccess: (outcomes) => {
      invalidate();
      setResults(outcomes);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
    onError: invalidate,
  });

  let replacedRides = t("replaceNow");
  if (needsApproval) replacedRides = t("replaceWaits");
  else if (needsApproval === undefined) replacedRides = tRide("changeUnknown");

  // Only students on show can be sent.
  const clearStudents = () => {
    form.setValue("student_ids", []);
  };

  if (results) {
    const names = new Map(
      (students.data?.items ?? []).map((student) => [
        student.id,
        `${student.first_name} ${student.last_name}`,
      ]),
    );
    return (
      <BulkAssignResults
        open={open}
        onOpenChange={onOpenChange}
        results={results}
        names={names}
        needsApproval={needsApproval}
      />
    );
  }

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("submit")}
    >
      {needsApproval !== false && (
        <Alert variant="info" appearance="light">
          {tRide(needsApproval ? "needsApproval" : "approvalUnknown")}
        </Alert>
      )}
      <SessionField form={form} onPick={clearStudents} />
      {placesError && (
        <Alert variant="destructive" appearance="light">
          {resolveErrorMessage(placesError, tErrors, t("classesLoadError"))}
        </Alert>
      )}
      <div className="flex flex-wrap gap-2.5">
        <FilterSelect
          label={t("class")}
          value={classId}
          onChange={(picked) => {
            setClassId(picked);
            setSectionId("");
            clearStudents();
          }}
          options={classes.data ?? []}
        />
        <FilterSelect
          label={t("section")}
          allLabel={t("allSections")}
          value={sectionId}
          onChange={(picked) => {
            setSectionId(picked);
            clearStudents();
          }}
          options={sections.data ?? []}
          disabled={classId === ""}
        />
      </div>
      <BulkStudentsField
        form={form}
        students={students}
        isClassChosen={classId !== ""}
        isSessionChosen={sessionId !== ""}
      />
      <RideFields form={form} />
      <FormSwitchField
        form={form}
        name="replace"
        label={t("replace")}
        description={`${replacedRides} ${tRide("changeAnyRequest")}`}
      />
    </FormDialogLayout>
  );
}
