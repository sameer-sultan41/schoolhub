"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { Alert, Button, Form } from "@schoolhub/ui";

import { FormTextField } from "@/components/form-text-field";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import {
  createYearCloseSchema,
  type YearCloseFormValues,
} from "@/services/modules/leave-balances/leave-balances.schema";
import { useYearClose } from "./use-year-close";
import { YearCloseResult } from "./year-close-result";

export interface YearCloseDialogProps {
  onOpenChange: (open: boolean) => void;
}

/**
 * Closes an ended leave year: carries each balance's unused days forward up to its policy's cap
 * and opens the next year's rows. The form asks for the year's last day and confirms; the dialog
 * then watches the job. With no next academic session the close is deferred, and says so.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function YearCloseDialog({ onOpenChange }: YearCloseDialogProps) {
  const t = useTranslations("hr.balances.yearClose");
  const tCommon = useTranslations("common");

  const schema = useMemo(() => createYearCloseSchema({ yearEnd: t("yearEndRequired") }), [t]);
  const form = useForm<YearCloseFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { year_end: "" },
  });
  const run = useYearClose(form);

  return (
    <ResponsiveDialog open onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="max-w-lg" closeLabel={tCommon("close")}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{t("title")}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <Form {...form}>
          <form noValidate onSubmit={run.handleSubmit}>
            <ResponsiveDialogBody className="space-y-4">
              {run.isStarted ? (
                <YearCloseResult
                  result={run.result}
                  hasFailed={run.hasFailed}
                  isRunning={run.isRunning}
                  isStalled={run.isStalled}
                  isPollRefused={run.isPollRefused}
                  onResume={run.resume}
                />
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">{t("intro")}</p>
                  {run.formError && <Alert variant="destructive">{run.formError}</Alert>}
                  <FormTextField form={form} name="year_end" type="date" label={t("yearEnd")} />
                </>
              )}
            </ResponsiveDialogBody>
            <ResponsiveDialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  onOpenChange(false);
                }}
              >
                {run.isStarted ? tCommon("close") : tCommon("cancel")}
              </Button>
              {!run.isStarted && (
                <Button type="submit" isLoading={run.isPending} loadingLabel={tCommon("saving")}>
                  {t("submit")}
                </Button>
              )}
            </ResponsiveDialogFooter>
          </form>
        </Form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
