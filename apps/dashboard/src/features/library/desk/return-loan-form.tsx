"use client";

import { useEffect, useId, useMemo, type SyntheticEvent } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import {
  Alert,
  Button,
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormMessage,
  RadioGroup,
  RadioGroupItem,
} from "@schoolhub/ui";

import { COPY_CONDITION_LABEL_KEY } from "@/features/library/shared/copy-labels";
import { useAttemptKey } from "@/features/library/shared/use-attempt-key";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { Services, type BookIssueRecord } from "@/services";
import {
  RETURN_CONDITIONS,
  RETURN_ERROR_FIELDS,
} from "@/services/modules/library/issues/book-issues-constant";
import { toReturnCondition } from "@/services/modules/library/issues/book-issues-helper";
import {
  createReturnFormSchema,
  type ReturnFormValues,
} from "@/services/modules/library/issues/book-issues.schema";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { useScanWatch } from "./scan-watch-provider";

export interface ReturnLoanFormProps {
  loan: BookIssueRecord;
  onReturned: (loan: BookIssueRecord) => void;
  /** Called as a return is sent, before any answer: from then on the loan may have ended. */
  onSent: () => void;
  onCancel: () => void;
}

/** The second step of a return: check the book, choose its condition and confirm. No condition is
 * chosen beforehand, so nobody records one they did not look at. */
export function ReturnLoanForm({ loan, onReturned, onSent, onCancel }: ReturnLoanFormProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const conditionLabelId = useId();
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const send = useAttemptKey();
  const watch = useScanWatch();

  const schema = useMemo(
    () => createReturnFormSchema({ required: t("desk.return.conditionRequired") }),
    [t],
  );
  const form = useForm<ReturnFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { condition: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: ReturnFormValues) => {
      const condition = toReturnCondition(values.condition);
      onSent();
      return send(JSON.stringify([loan.id, condition]), (key) =>
        Services.bookIssues.returnLoan(loan.id, condition, key),
      );
    },
    knownFields: RETURN_ERROR_FIELDS,
    onSuccess: (returned) => {
      invalidate();
      onReturned(returned);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  useEffect(() => {
    if (watch.mayTakeFocus()) form.setFocus("condition");
  }, [form, watch]);

  function onSubmit(event: SyntheticEvent) {
    // The button is about to be disabled, and a disabled one swallows the next scan unseen.
    event.currentTarget.querySelector<HTMLElement>("[role=radio][aria-checked=true]")?.focus();
    handleSubmit(event);
  }

  return (
    <Form {...form}>
      <form noValidate onSubmit={onSubmit} className="space-y-4">
        {formError && <Alert variant="destructive">{formError}</Alert>}
        <FormField
          control={form.control}
          name="condition"
          render={({ field }) => (
            <FormItem>
              <span id={conditionLabelId} className="text-sm font-medium">
                {t("desk.return.condition")}
              </span>
              <FormControl>
                <RadioGroup
                  aria-labelledby={conditionLabelId}
                  value={field.value}
                  onValueChange={field.onChange}
                  className="flex flex-wrap gap-4"
                >
                  {RETURN_CONDITIONS.map((condition, index) => (
                    <label key={condition} className="flex items-center gap-2 text-sm">
                      <RadioGroupItem value={condition} ref={index === 0 ? field.ref : undefined} />
                      {t(COPY_CONDITION_LABEL_KEY[condition])}
                    </label>
                  ))}
                </RadioGroup>
              </FormControl>
              {loan.student_id !== null && (
                <FormDescription>{t("desk.return.damagedHint")}</FormDescription>
              )}
              <FormMessage />
            </FormItem>
          )}
        />
        <div className="flex flex-wrap gap-2.5">
          <Button type="submit" isLoading={isPending} loadingLabel={t("desk.return.submitting")}>
            {t("desk.return.submit")}
          </Button>
          <Button type="button" variant="outline" disabled={isPending} onClick={onCancel}>
            {t("desk.return.scanAnother")}
          </Button>
        </div>
      </form>
    </Form>
  );
}
