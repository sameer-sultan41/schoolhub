"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Card, CardContent, Input, Label } from "@schoolhub/ui";
import { Sparkles } from "lucide-react";

import { reportPath } from "@/config/paths";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import { useSubmitGuard } from "@/hooks/use-submit-guard";
import { MODULE_DISABLED_CODE } from "@/lib/constants";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import {
  ApiError,
  Services,
  type ReportAnswer,
  type ReportDefinition,
  type ReportKey,
} from "@/services";
import { toReportConfig } from "@/services/modules/reporting/catalog/catalog-helper";
import { REPORT_QUESTION_MAX_LENGTH } from "@/services/modules/reporting/questions/questions-constant";
import { readResolvedReport } from "@/services/modules/reporting/questions/questions-helper";
import { AskAnswer, reportRunKey, type AskedReport } from "./ask-answer";

export interface AskPanelProps {
  /** Every report the viewer can run. */
  reports: readonly ReportDefinition[];
}

/** Asks for a report in everyday words, and shows the one chosen with its filters to correct. The
 * question stays out of the URL, since it may hold a name. */
export function AskPanel({ reports }: AskPanelProps) {
  const t = useTranslations("reporting.ask");
  const tErrors = useTranslations("errors");
  const labels = useReportLabels();
  const inputId = useId();
  const hintId = useId();
  const [question, setQuestion] = useState("");
  const queryClient = useQueryClient();
  const { guard } = useSubmitGuard();

  async function askForReport(text: string) {
    const answer = await Services.reportQuestions.askReport(text);
    return { answer, chosen: await readChosen(answer) };
  }

  async function readChosen({ resolved, result }: ReportAnswer): Promise<AskedReport | null> {
    if (resolved === null) return null;
    // The catalog on screen can be older than the answer.
    const definition =
      reports.find(({ key }) => key === resolved.report_key) ??
      (await Services.reportCatalog.fetchReport(resolved.report_key));
    const form = readResolvedReport(definition, resolved);
    if (result === null || form.openFields.length > 0) return { definition, ...form, ran: null };
    const ran = toReportConfig(definition, form.values);
    queryClient.setQueryData(reportRunKey(definition.key, ran), result);
    return { definition, ...form, ran };
  }

  const ask = useMutation({
    mutationFn: askForReport,
    // Offline, it fails and says so instead of waiting.
    networkMode: "always",
  });
  const asked = question.trim();
  const isDisabled = ask.error instanceof ApiError && ask.error.code === MODULE_DISABLED_CODE;
  const { answer, chosen } = ask.data ?? {};

  function submit() {
    if (asked === "") return;
    // One question at a time, so a late answer never replaces a newer one.
    void guard(
      () =>
        new Promise<void>((resolve) => {
          ask.mutate(asked, {
            onSettled: () => {
              resolve();
            },
          });
        }),
    );
  }

  function status() {
    if (ask.isPending) return t("reading");
    if (!answer) return "";
    if (chosen) return t("chosen", { report: labels.title(chosen.definition) });
    return t(answer.isAnswered ? "noReport" : "noAnswer");
  }

  function titleOf(key: ReportKey) {
    const definition = reports.find((report) => report.key === key);
    return definition ? labels.title(definition) : labels.titleOf(key);
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-4">
          <form
            noValidate
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <Label htmlFor={inputId}>{t("label")}</Label>
            <div className="flex flex-wrap gap-2.5">
              <Input
                id={inputId}
                dir="auto"
                className="min-w-48 flex-1"
                value={question}
                maxLength={REPORT_QUESTION_MAX_LENGTH}
                placeholder={t("placeholder")}
                aria-describedby={hintId}
                onChange={(event) => {
                  setQuestion(event.target.value);
                }}
              />
              <Button type="submit" disabled={asked === "" || ask.isPending}>
                <Sparkles aria-hidden="true" />
                {t("submit")}
              </Button>
            </div>
            <p id={hintId} className="text-sm text-muted-foreground">
              {t("namesHint")}
            </p>
          </form>
          {ask.isError && (
            <Alert variant="destructive">
              <AlertDescription>
                {resolveErrorMessage(
                  foldUnknownFieldErrors(ask.error),
                  tErrors,
                  t("failed"),
                  NON_FIELD,
                )}
                {isDisabled && <p>{t("listStillWorks")}</p>}
              </AlertDescription>
            </Alert>
          )}
          {answer?.budgetWarning && (
            <Alert variant="warning">
              <AlertDescription>{t("budgetWarning")}</AlertDescription>
            </Alert>
          )}
          <p role="status" className="text-sm break-words text-muted-foreground">
            {status()}
          </p>
          {answer && answer.suggestions.length > 0 && (
            <ul aria-label={t("suggestionsLabel")} className="flex flex-col gap-2">
              {answer.suggestions.map((key) => (
                <li key={key}>
                  <Link
                    href={reportPath(key)}
                    className="text-sm font-medium break-words text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {titleOf(key)}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {chosen && <AskAnswer key={ask.submittedAt} asked={chosen} />}
    </div>
  );
}
