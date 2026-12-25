"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Button,
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
} from "@schoolhub/ui";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import { readVerificationCode } from "@/services/modules/certificate-verification/certificate-verification-helper";
import {
  createVerificationSchema,
  type VerificationFormValues,
} from "@/services/modules/certificate-verification/certificate-verification.schema";

interface VerificationFormProps {
  isChecking: boolean;
  onSubmit: (code: string) => void;
  /** The field changed, or was refused: an answer on screen is no longer about it. */
  onClear: () => void;
}

/** The code by hand, for a reader who cannot scan the QR code. */
export function VerificationForm({ isChecking, onSubmit, onClear }: VerificationFormProps) {
  const t = useTranslations("verify.form");
  const schema = useMemo(() => createVerificationSchema({ required: t("required") }), [t]);
  const form = useForm<VerificationFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { code: "" },
  });

  return (
    <Form {...form}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(event) => {
          void form.handleSubmit((values) => {
            onSubmit(readVerificationCode(values.code));
          }, onClear)(event);
        }}
      >
        <FormField
          control={form.control}
          name="code"
          render={({ field }) => (
            <FormItem>
              <FormLabel required>{t("code")}</FormLabel>
              <FormControl required>
                <Input
                  {...field}
                  onChange={(event) => {
                    field.onChange(event);
                    onClear();
                  }}
                  dir="ltr"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </FormControl>
              <FormDescription>{t("hint")}</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" block isLoading={isChecking} loadingLabel={t("submitting")}>
          {t("submit")}
        </Button>
      </form>
    </Form>
  );
}
