"use client";

import { useMemo, useRef } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type BulkMarkInput } from "@/services";
import {
  LATE_REGISTER_ERROR_FIELDS,
  LATE_REGISTER_REASON_MAX_LENGTH,
  LATE_REGISTERS_QUERY_MODULE,
} from "@/services/modules/late-registers/late-registers-constant";
import {
  createLateRegisterFormSchema,
  type LateRegisterFormValues,
} from "@/services/modules/late-registers/late-registers.schema";

export interface LateRegisterDialogProps {
  /** The marks to send, fixed while the dialog is open. */
  register: BulkMarkInput;
  onOpenChange: (open: boolean) => void;
  onSent: () => void;
  /** Called with every refusal; the caller closes the dialog for one the register must show. */
  onRefused: (error: unknown) => void;
}

/**
 * Sends a locked day's register for approval, with the reason it is late.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function LateRegisterDialog({
  register,
  onOpenChange,
  onSent,
  onRefused,
}: LateRegisterDialogProps) {
  const t = useTranslations("attendance");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const schema = useMemo(
    () =>
      createLateRegisterFormSchema({
        reasonRequired: t("register.late.reasonRequired"),
        reasonTooLong: t("correction.reasonTooLong"),
      }),
    [t],
  );
  const form = useForm<LateRegisterFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { reason: "" },
  });
  // A retry of the same request keeps its key, so a lost answer is replayed; a new reason is a
  // new request.
  const attempt = useRef<{ reason: string; key: string } | null>(null);
  function keyFor(reason: string): string {
    if (attempt.current?.reason !== reason) {
      attempt.current = { reason, key: crypto.randomUUID() };
    }
    return attempt.current.key;
  }

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: ({ reason }: LateRegisterFormValues) =>
      Services.lateRegisters.sendLateRegister({ ...register, reason }, keyFor(reason)),
    knownFields: LATE_REGISTER_ERROR_FIELDS,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.module(LATE_REGISTERS_QUERY_MODULE),
      });
      toast.success(t("register.late.sent"));
      onSent();
    },
    onError: onRefused,
    networkMode: "always",
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("register.late.title")}
      description={t("register.late.description", {
        count: register.entries.length,
        date: formatDate(register.attendanceDate, locale),
      })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      holdOpenWhilePending
      submitLabel={t("register.late.submit")}
      submittingLabel={t("register.late.submitting")}
    >
      <FormField
        control={form.control}
        name="reason"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("correction.fields.reason")}</FormLabel>
            <FormControl>
              <Textarea maxLength={LATE_REGISTER_REASON_MAX_LENGTH} {...field} />
            </FormControl>
            <FormDescription>{t("register.late.reasonHint")}</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialogLayout>
  );
}
