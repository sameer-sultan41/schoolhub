"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import {
  Button,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
} from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { PasswordField } from "@/features/auth/password-field";
import { useDescribeMfaLock } from "@/features/auth/use-describe-mfa-lock";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { ApiError, Services } from "@/services";
import { createMfaDisableSchema, type MfaDisableValues } from "@/services/modules/auth/auth.schema";

const DEFAULTS: MfaDisableValues = { current_password: "", factor: "code", code: "" };

export interface TurnOffTwoStepDialogProps {
  onTurnedOff: () => void;
  /** Someone reset it meanwhile: what the page shows is stale. */
  onAlreadyOff: () => void;
  onClose: () => void;
  onCloseFocus: () => void;
}

/** Turns two-step sign-in off, given the password and a code or a recovery code. A refusal stays
 * in the dialog. Mounted only while open. */
export function TurnOffTwoStepDialog({
  onTurnedOff,
  onAlreadyOff,
  onClose,
  onCloseFocus,
}: TurnOffTwoStepDialogProps) {
  const t = useTranslations("account.twoStep.disable");
  const tVerify = useTranslations("auth.mfa.verify");
  const tEnroll = useTranslations("auth.mfa.enroll");
  const tCommon = useTranslations("common");
  const describeLock = useDescribeMfaLock();
  const schema = useMemo(
    () =>
      createMfaDisableSchema({
        codeInvalid: tVerify("codeInvalid"),
        required: tCommon("requiredField"),
      }),
    [tVerify, tCommon],
  );
  const form = useForm<MfaDisableValues>({
    resolver: zodResolver(schema),
    defaultValues: DEFAULTS,
  });
  const isCode = useWatch({ control: form.control, name: "factor" }) === "code";

  const { handleSubmit, formError, clearFormError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: ({ current_password, factor, code }: MfaDisableValues) =>
      Services.auth.disableMfa({
        current_password,
        ...(factor === "code" ? { code } : { recovery_code: code }),
      }),
    knownFields: ["current_password", "code"],
    onSuccess: onTurnedOff,
    describeError: describeLock,
    onError: (error) => {
      if (error instanceof ApiError && error.code === "mfa_not_enabled") onAlreadyOff();
    },
    close: onClose,
    fallbackMessage: tCommon("submitFailed"),
    // It holds the password.
    gcTime: 0,
    networkMode: "always",
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onClose}
      holdOpenWhilePending
      title={t("title")}
      description={t("description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submitLabel={t("submit")}
      submittingLabel={t("submitting")}
      onCloseFocus={onCloseFocus}
    >
      <PasswordField
        control={form.control}
        name="current_password"
        label={tEnroll("password")}
        autoComplete="current-password"
      />
      <FormField
        control={form.control}
        name="code"
        render={({ field }) => (
          <FormItem>
            <FormLabel required>{tVerify(isCode ? "code" : "recoveryCode")}</FormLabel>
            <FormControl required>
              <Input
                {...field}
                autoComplete="one-time-code"
                inputMode={isCode ? "numeric" : "text"}
              />
            </FormControl>
            <FormDescription>{tVerify(isCode ? "codeHint" : "recoveryHint")}</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={isPending}
        onClick={() => {
          form.setValue("factor", isCode ? "recovery" : "code");
          form.resetField("code");
          clearFormError();
        }}
      >
        {tVerify(isCode ? "useRecovery" : "useCode")}
      </Button>
    </FormDialogLayout>
  );
}
