"use client";

import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services } from "@/services";
import { DECISION_NOTE_MAX } from "@/services/modules/transport/assignments/assignments-constant";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import type { DecideRequestDialogProps } from "./approve-request-dialog";

/** Rejects a request, with a reason if one is given. Mounted only while open. */
export function RejectRequestDialog({ open, onOpenChange, request }: DecideRequestDialogProps) {
  const t = useTranslations("transport.requests");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const name = request.student_name;
  const form = useForm({ defaultValues: { note: "" } });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: ({ note }: { note: string }) =>
      Services.transportAssignments.rejectAssignment(request.id, note.trim()),
    knownFields: ["note"],
    onSuccess: () => {
      invalidate();
      toast.success(t("rejected", { name }));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
    onError: invalidate,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("rejectTitle", { name })}
      description={t("rejectDescription")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("reject")}
    >
      <FormTextField form={form} name="note" label={t("note")} maxLength={DECISION_NOTE_MAX} />
    </FormDialogLayout>
  );
}
