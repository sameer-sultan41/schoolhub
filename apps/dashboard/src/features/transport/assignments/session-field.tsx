"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { Alert, Button } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { useAcademicSession } from "@/components/academic-session/use-academic-session";
import { LOCKED_SESSION_STATUSES } from "@/services/modules/school-organization/school-organization-constant";
import type { RideFormValues } from "@/services/modules/transport/assignments/assignments.schema";

export interface SessionFieldProps {
  form: UseFormReturn<RideFormValues>;
  onPick?: () => void;
}

/** The session a ride is for: the current one unless another open one is picked. */
export function SessionField({ form, onPick }: SessionFieldProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const { sessions, session, isLocked, isError, refetch } = useAcademicSession("");
  const currentId = session && !isLocked ? session.id : "";

  // The sessions can arrive after the form has opened.
  useEffect(() => {
    if (currentId !== "" && form.getValues("academic_session_id") === "") {
      form.setValue("academic_session_id", currentId);
    }
  }, [currentId, form]);

  return (
    <>
      {isError && (
        <Alert variant="destructive" appearance="light">
          <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
            <p>{t("ride.sessionsLoadError")}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void refetch();
              }}
            >
              {tCommon("retry")}
            </Button>
          </div>
        </Alert>
      )}
      <FormSelectField
        form={form}
        name="academic_session_id"
        label={t("assignments.session")}
        placeholder={t("assignments.session")}
        options={(sessions ?? []).filter(
          (candidate) => !LOCKED_SESSION_STATUSES.includes(candidate.status),
        )}
        disabled={!sessions}
        onPick={onPick}
      />
    </>
  );
}
