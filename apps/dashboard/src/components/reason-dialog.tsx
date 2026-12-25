"use client";

import { useMemo, type ReactNode } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";

const reasonSchema = (min: number, required: string, max: number) =>
  z.object({ reason: z.string().trim().min(min, required).max(max) });
type ReasonValues = z.infer<ReturnType<typeof reasonSchema>>;

export interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  intro: string;
  reasonLabel: string;
  /** The longest reason the server takes; the box stops typing at it. */
  reasonMax: number;
  /** True when the server takes the action without a reason too. */
  isReasonOptional?: boolean;
  submitLabel: string;
  doneMessage: string;
  /** The query module the write stales (the tab's own list). */
  queryModule: string;
  /** The colon-action: Revoke discount, Waive fine, Void voucher. Resolves once the server accepted it.
   * The key stays the same until the reason changes, for an endpoint that takes one. */
  action: (reason: string, idempotencyKey: string) => Promise<unknown>;
  /** Called after the module's own refresh, for a write that also stales other modules' reads. */
  onDone?: () => void;
  /** True reloads the module after a refusal too, when somebody else may have acted first. */
  refreshOnRefusal?: boolean;
  /** Called with every refusal, for a caller that reads the one record again itself. */
  onError?: (error: unknown) => void;
  /** The fields with an input (`reason`): a server error on any other, like a refused `status`, shows as the form's message. */
  knownFields: readonly string[];
  /** The caller's own wording for a refusal (`useFormDialogSubmit`). */
  describeError?: (error: unknown) => string | undefined;
  /** Shown above the reason, e.g. that the record changed since the dialog opened. */
  notice?: ReactNode;
  /** Holds the submit back while Cancel stays open. */
  submitDisabled?: boolean;
}

/**
 * A confirm dialog that asks for the reason a lifecycle action needs (Revoke a discount, Waive a
 * fine, Void a voucher). The server's refusal (422) shows inline and the dialog stays open; the tab's list
 * reloads on success, and on a refusal with `refreshOnRefusal`. It can't be closed while the server
 * is deciding: `onOpenChange` from a late answer would close whatever the caller had opened since.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  intro,
  reasonLabel,
  reasonMax,
  isReasonOptional = false,
  submitLabel,
  doneMessage,
  queryModule,
  action,
  onDone,
  refreshOnRefusal = false,
  onError,
  knownFields,
  describeError,
  notice,
  submitDisabled,
}: ReasonDialogProps) {
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(queryModule);

  const schema = useMemo(
    () => reasonSchema(isReasonOptional ? 0 : 1, tCommon("requiredField"), reasonMax),
    [isReasonOptional, tCommon, reasonMax],
  );
  const form = useForm<ReasonValues>({
    resolver: zodResolver(schema),
    defaultValues: { reason: "" },
  });

  const idempotencyKey = useIdempotencyKey(form);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: ReasonValues) => action(values.reason.trim(), idempotencyKey.current()),
    knownFields,
    // Offline it fails at once: a waiting write would hold the dialog open with no way out.
    networkMode: "always",
    onSuccess: () => {
      invalidate();
      onDone?.();
      toast.success(doneMessage);
    },
    close: () => {
      onOpenChange(false);
    },
    onError: (error) => {
      if (refreshOnRefusal) invalidate();
      onError?.(error);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={intro}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      holdOpenWhilePending
      submittingLabel={tCommon("saving")}
      submitLabel={submitLabel}
      submitDisabled={submitDisabled}
    >
      {notice}
      <FormField
        control={form.control}
        name="reason"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{reasonLabel}</FormLabel>
            <FormControl>
              <Textarea rows={3} maxLength={reasonMax} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialogLayout>
  );
}
