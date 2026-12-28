"use client";

import { useEffect, useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { Alert, Skeleton } from "@schoolhub/ui";

import { useAcademicSession } from "@/components/academic-session/use-academic-session";
import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { isIsoDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services, type BulkAssignResult, type RouteRecord } from "@/services";
import {
  BULK_ASSIGN_MAX,
  COPY_RIDERS_ERROR_FIELDS,
  COPY_RIDERS_RESOURCE,
} from "@/services/modules/transport/assignments/assignments-constant";
import {
  defaultCopyRiders,
  sessionsAfter,
} from "@/services/modules/transport/assignments/assignments-helper";
import {
  createCopyRidersSchema,
  type CopyRidersFormValues,
} from "@/services/modules/transport/assignments/assignments.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { BulkAssignResults } from "./bulk-assign-results";
import { CopyRidersList } from "./copy-riders-list";
import { SessionsLoadError } from "./sessions-load-error";
import { useApprovalSetting } from "./use-approval-setting";

export interface CopyRidersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  route: RouteRecord;
}

/** Gives a route's riders of one session the same ride in the next: shows what would happen to
 * each, lets any be left out, then shows what did happen (ADR-0078). Mounted only while open. */
export function CopyRidersDialog({ open, onOpenChange, route }: CopyRidersDialogProps) {
  const t = useTranslations("transport.copyRiders");
  const tRide = useTranslations("transport.ride");
  const tForm = useTranslations("transport.form");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const needsApproval = useApprovalSetting();
  const { sessions, isError: isSessionsError, refetch } = useAcademicSession("");
  /** The riders left out, not those chosen: a new check then starts with everyone it can copy. */
  const [unticked, setUnticked] = useState<readonly string[]>([]);
  /** The target session the viewer edited the first day for: another session starts afresh. */
  const [dayTypedFor, setDayTypedFor] = useState<string | null>(null);
  const [results, setResults] = useState<BulkAssignResult[] | null>(null);

  const schema = useMemo(
    () =>
      createCopyRidersSchema({
        required: tCommon("requiredField"),
        dateInvalid: tForm("dateInvalid"),
      }),
    [tCommon, tForm],
  );
  const form = useForm<CopyRidersFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { source_session_id: "", academic_session_id: "", start_date: "" },
  });
  const [sourceId, targetId, startDate] = useWatch({
    control: form.control,
    name: ["source_session_id", "academic_session_id", "start_date"],
  });

  // The sessions can arrive after the form has opened.
  useEffect(() => {
    if (sessions && form.getValues("source_session_id") === "") {
      form.reset(defaultCopyRiders(sessions));
    }
  }, [sessions, form]);

  // The preview fills the day in until the viewer edits it, clearing it included.
  const isDayTyped = dayTypedFor === targetId;
  const query = {
    route_id: route.id,
    source_session_id: sourceId,
    academic_session_id: targetId,
    start_date: isDayTyped && isIsoDate(startDate) ? startDate : undefined,
  };
  const preview = useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, COPY_RIDERS_RESOURCE, query),
    queryFn: () => Services.transportAssignments.fetchCopyRidersPreview(query),
    enabled: sourceId !== "" && targetId !== "",
  });
  const firstDay = preview.data?.start_date;
  useEffect(() => {
    if (!isDayTyped && firstDay !== undefined && startDate !== firstDay) {
      form.setValue("start_date", firstDay);
    }
  }, [firstDay, isDayTyped, startDate, form]);

  const sessionStart = preview.data?.session_start_date;
  const isStartLate =
    sessionStart !== undefined && isIsoDate(startDate) && startDate > sessionStart;

  const ready = (preview.data?.riders ?? []).filter((rider) => rider.check === "ready");
  const selected = ready
    .map((rider) => rider.student_id)
    .filter((studentId) => !unticked.includes(studentId));

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CopyRidersFormValues) =>
      Services.transportAssignments.copyRiders({
        ...values,
        route_id: route.id,
        student_ids: selected,
      }),
    knownFields: COPY_RIDERS_ERROR_FIELDS,
    onSuccess: (outcomes) => {
      invalidate();
      setResults(outcomes);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
    onError: invalidate,
  });

  if (results) {
    const names = new Map(
      (preview.data?.riders ?? []).map((rider) => [rider.student_id, rider.student_name]),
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

  function previewError(error: unknown): string {
    const issue = error instanceof ApiError ? Object.values(error.fieldErrors())[0] : undefined;
    return transportRefusal(error) ?? issue ?? resolveErrorMessage(error, tErrors, t("loadError"));
  }

  function riders() {
    if (targetId === "" || sourceId === "") {
      return <p className="text-sm text-muted-foreground">{t("chooseSessions")}</p>;
    }
    if (preview.isError) {
      return (
        <Alert variant="destructive" appearance="light">
          {previewError(preview.error)}
        </Alert>
      );
    }
    if (!preview.data) {
      return (
        <div role="status" aria-busy="true">
          <span className="sr-only">{t("loading")}</span>
          <Skeleton className="h-24 w-full" />
        </div>
      );
    }
    return (
      <CopyRidersList
        preview={preview.data}
        selected={selected}
        onChange={(chosen) => {
          setUnticked(ready.map((rider) => rider.student_id).filter((id) => !chosen.includes(id)));
        }}
      />
    );
  }

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("title", { route: route.name })}
      description={t("description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("submit", { count: selected.length })}
      submitDisabled={preview.isError || selected.length === 0 || selected.length > BULK_ASSIGN_MAX}
    >
      {needsApproval !== false && (
        <Alert variant="info" appearance="light">
          {tRide(needsApproval ? "needsApproval" : "approvalUnknown")}
        </Alert>
      )}
      {isSessionsError && <SessionsLoadError refetch={refetch} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormSelectField
          form={form}
          name="source_session_id"
          label={t("from")}
          placeholder={t("from")}
          options={sessions ?? []}
          disabled={!sessions}
          onPick={(picked) => {
            const isStillLater = sessionsAfter(sessions ?? [], picked).some(
              (session) => session.id === targetId,
            );
            if (!isStillLater) form.setValue("academic_session_id", "");
          }}
        />
        <FormSelectField
          form={form}
          name="academic_session_id"
          label={t("to")}
          placeholder={t("to")}
          options={sessionsAfter(sessions ?? [], sourceId)}
          disabled={!sessions}
          onPick={() => {
            setDayTypedFor(null);
            form.resetField("start_date", { defaultValue: "" });
          }}
        />
      </div>
      <FormTextField
        form={form}
        name="start_date"
        type="date"
        label={tRide("firstDay")}
        description={isStartLate ? t("startsLate") : undefined}
        onEdit={() => {
          setDayTypedFor(targetId);
        }}
      />
      {riders()}
    </FormDialogLayout>
  );
}
