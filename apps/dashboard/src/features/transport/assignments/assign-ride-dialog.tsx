"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { StudentPicker, type PickedStudent } from "@/components/student-picker";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type AssignmentRecord } from "@/services";
import {
  CHANGE_ROUTE_ERROR_FIELDS,
  RIDE_ERROR_FIELDS,
} from "@/services/modules/transport/assignments/assignments-constant";
import { buildAssignInput } from "@/services/modules/transport/assignments/assignments-helper";
import type { RideFormValues } from "@/services/modules/transport/assignments/assignments.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { RideFields } from "./ride-fields";
import { SessionField } from "./session-field";
import { useApprovalSetting } from "./use-approval-setting";
import { useRideForm } from "./use-ride-form";

export interface AssignRideDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The ride or request to replace; omitted to assign a student. */
  ride?: AssignmentRecord;
}

/** The message saying what happens to the ride the student has now, or to this new one. */
function useNoticeKey(ride: AssignmentRecord | undefined): string | null {
  const needsApproval = useApprovalSetting();
  if (!ride) return needsApproval ? "needsApproval" : null;
  if (ride.status === "pending") return "changeRequest";
  if (needsApproval === undefined) return "changeUnknown";
  return needsApproval ? "changeWaits" : "changeNow";
}

/** Puts a student on a route, or moves them to another one, which replaces the ride they have.
 * Mounted only while open. */
export function AssignRideDialog({ open, onOpenChange, ride }: AssignRideDialogProps) {
  const t = useTranslations("transport.ride");
  const tAssignments = useTranslations("transport.assignments");
  const tCommon = useTranslations("common");
  const studentLabelId = useId();
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const noticeKey = useNoticeKey(ride);
  const [student, setStudent] = useState<PickedStudent | null>(null);
  const form = useRideForm(ride);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: RideFormValues) =>
      Services.transportAssignments.assignTransport(
        values.student_ids[0] ?? "",
        buildAssignInput(values),
      ),
    knownFields: ride ? CHANGE_ROUTE_ERROR_FIELDS : RIDE_ERROR_FIELDS,
    onSuccess: (saved) => {
      invalidate();
      toast.success(
        saved.status === "pending"
          ? t("requested")
          : t("assigned", { name: saved.student_name, route: saved.route_name }),
      );
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
    // A full route or a ride made meanwhile: the seats shown are out of date.
    onError: invalidate,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={ride ? t("changeTitle", { name: ride.student_name }) : t("add")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={ride ? undefined : t("assign")}
      submitDisabled={ride !== undefined && !form.formState.isDirty}
    >
      {noticeKey && (
        <Alert variant="info" appearance="light">
          {t(noticeKey)}
        </Alert>
      )}
      {!ride && (
        <>
          <FormField
            control={form.control}
            name="student_ids"
            render={({ field }) => (
              <FormItem>
                <FormLabel id={studentLabelId}>{tAssignments("student")}</FormLabel>
                <FormControl>
                  <StudentPicker
                    value={student}
                    onChange={(picked) => {
                      setStudent(picked);
                      field.onChange(picked ? [picked.id] : []);
                    }}
                    aria-labelledby={studentLabelId}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <SessionField form={form} />
        </>
      )}
      <RideFields form={form} ride={ride} />
    </FormDialogLayout>
  );
}
