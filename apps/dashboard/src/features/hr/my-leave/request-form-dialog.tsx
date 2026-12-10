"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  Skeleton,
  Textarea,
} from "@schoolhub/ui";

import { AttachmentUploader, type UploadedAttachment } from "@/components/attachment-uploader";
import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { Services } from "@/services";
import {
  LEAVE_DAY_PARTS,
  LEAVE_DEFAULT_DAY_PART,
} from "@/services/modules/leave-requests/leave-requests-constant";
import { formatLeaveDays } from "@/services/modules/leave-requests/leave-requests-helper";
import {
  STAFF_LEAVE_ATTACHMENT_PURPOSE,
  STAFF_LEAVE_REASON_MAX_LENGTH,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import {
  createStaffLeaveSchema,
  type StaffLeaveFormValues,
} from "@/services/modules/staff-leave-requests/staff-leave-requests.schema";
import { useInvalidateMyLeave } from "./use-invalidate-my-leave";
import { useStaffLeaveTypes } from "./use-staff-leave-types";

const DEFAULTS: StaffLeaveFormValues = {
  leave_type_id: "",
  start_date: "",
  end_date: "",
  day_part: LEAVE_DEFAULT_DAY_PART,
  reason: "",
  attachment_file_id: "",
};

/** The fields that always have an input; anything else the server names (a leave-year
 * boundary, the balance) folds into the form's own message. */
const ALWAYS_SHOWN_FIELDS = ["leave_type_id", "start_date", "end_date", "reason"] as const;

export interface RequestFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * A staff member's own leave request: type, dates, a half day only when both dates are the
 * same, a reason and, when the type asks for one, a document uploaded first under
 * `hr.leave-attachment` and sent by id. The server counts the working days; the toast says how
 * many it counted. A server 422 shows under the field it names.
 *
 * Mounting contract: the caller mounts this only while it is open, so each open is a fresh form.
 */
export function RequestFormDialog({ open, onOpenChange }: RequestFormDialogProps) {
  const t = useTranslations("hr.myLeave.form");
  const tAttendance = useTranslations("attendance.leave");
  const locale = useLocale();
  const invalidate = useInvalidateMyLeave();
  const [attachment, setAttachment] = useState<UploadedAttachment[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const types = useStaffLeaveTypes({ activeOnly: true });

  const schema = useMemo(
    () =>
      createStaffLeaveSchema({
        typeRequired: t("errors.typeRequired"),
        startRequired: t("errors.startRequired"),
        endRequired: t("errors.endRequired"),
        endBeforeStart: t("errors.endBeforeStart"),
        halfDaySingleDay: t("errors.halfDaySingleDay"),
        reasonRequired: t("errors.reasonRequired"),
        reasonTooLong: t("errors.reasonTooLong", { max: STAFF_LEAVE_REASON_MAX_LENGTH }),
        attachmentRequired: t("errors.attachmentRequired"),
        requiresAttachment: (id) =>
          types.data?.find((type) => type.id === id)?.requires_attachment ?? false,
      }),
    [t, types.data],
  );
  const form = useForm<StaffLeaveFormValues>({
    resolver: zodResolver(schema),
    defaultValues: DEFAULTS,
  });
  const leaveTypeId = useWatch({ control: form.control, name: "leave_type_id" });
  const startDate = useWatch({ control: form.control, name: "start_date" });
  const endDate = useWatch({ control: form.control, name: "end_date" });
  const requiresAttachment =
    types.data?.find((type) => type.id === leaveTypeId)?.requires_attachment ?? false;
  // A half day covers one date; over a range the choice is gone and the request is full days.
  const isSingleDay = startDate !== "" && startDate === endDate;

  /** Writes a date, and drops a half day the new range no longer allows. */
  function setDate(name: "start_date" | "end_date", value: string) {
    form.setValue(name, value, { shouldValidate: form.formState.isSubmitted });
    const { start_date: start, end_date: end } = form.getValues();
    if (start !== end && form.getValues("day_part") !== LEAVE_DEFAULT_DAY_PART) {
      form.setValue("day_part", LEAVE_DEFAULT_DAY_PART);
    }
  }

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values) =>
      Services.staffLeaveRequests.createStaffLeave({
        leaveTypeId: values.leave_type_id,
        startDate: values.start_date,
        endDate: values.end_date,
        dayPart: values.day_part,
        reason: values.reason.trim(),
        attachmentFileId: values.attachment_file_id || undefined,
      }),
    // Read at error time: a hidden day part or attachment has no input to show its error under.
    knownFields: () => [
      ...ALWAYS_SHOWN_FIELDS,
      ...(isSingleDay ? ["day_part"] : []),
      ...(requiresAttachment ? ["attachment_file_id"] : []),
    ],
    onSuccess: (created) => {
      invalidate();
      toast.success(t("done", { days: formatLeaveDays(created.days_count, locale) }));
      onOpenChange(false);
    },
    fallbackMessage: t("failed"),
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("submitting")}
      submitLabel={t("submit")}
      submitDisabled={isUploading || types.isPending}
    >
      {types.isPending ? (
        <Skeleton className="h-9 w-full" />
      ) : (
        <FormSelectField
          form={form}
          name="leave_type_id"
          label={t("type")}
          placeholder={t("typePlaceholder")}
          options={types.data ?? []}
          disabled={types.isError}
          description={types.isError ? t("typesFailed") : undefined}
          onPick={() => {
            // A type that needs no document leaves nothing attached from the one before.
            setAttachment([]);
            form.setValue("attachment_file_id", "");
          }}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          control={form.control}
          name="start_date"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("startDate")}</FormLabel>
              <FormControl>
                <Input
                  type="date"
                  {...field}
                  onChange={(event) => {
                    setDate("start_date", event.target.value);
                  }}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="end_date"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("endDate")}</FormLabel>
              <FormControl>
                <Input
                  type="date"
                  min={startDate || undefined}
                  {...field}
                  onChange={(event) => {
                    setDate("end_date", event.target.value);
                  }}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
      {isSingleDay && (
        <FormSelectField
          form={form}
          name="day_part"
          label={t("dayPart")}
          placeholder={t("dayPart")}
          options={LEAVE_DAY_PARTS.map((part) => ({
            id: part,
            name: tAttendance(`dayPart.${part}`),
          }))}
        />
      )}
      <FormField
        control={form.control}
        name="reason"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("reason")}</FormLabel>
            <FormControl>
              <Textarea rows={3} maxLength={STAFF_LEAVE_REASON_MAX_LENGTH} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      {requiresAttachment && (
        <FormField
          control={form.control}
          name="attachment_file_id"
          render={() => (
            <FormItem>
              <FormControl>
                <AttachmentUploader
                  purpose={STAFF_LEAVE_ATTACHMENT_PURPOSE}
                  label={t("attachment")}
                  value={attachment}
                  onChange={(next) => {
                    setAttachment(next);
                    form.setValue("attachment_file_id", next[0]?.id ?? "", {
                      shouldValidate: form.formState.isSubmitted,
                    });
                  }}
                  onUploadingChange={setIsUploading}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      )}
    </FormDialogLayout>
  );
}
