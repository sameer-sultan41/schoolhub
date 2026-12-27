"use client";

import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Card, CardContent } from "@schoolhub/ui";

import { AskForm } from "@/components/ask-form";
import { reportPath } from "@/config/paths";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import { Services, type ReportAnswer, type ReportDefinition, type ReportKey } from "@/services";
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
  const labels = useReportLabels();
  const queryClient = useQueryClient();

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
    const isHeld = form.openFields.length > 0 || form.values.unreadable.length > 0;
    if (result === null || isHeld) return { definition, ...form, ran: null };
    const ran = toReportConfig(definition, form.values);
    queryClient.setQueryData(reportRunKey(definition.key, ran), result);
    return { definition, ...form, ran };
  }

  const ask = useMutation({
    mutationFn: askForReport,
    // Offline, it fails and says so instead of waiting.
    networkMode: "always",
  });
  const { answer, chosen } = ask.data ?? {};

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
          <AskForm
            texts={{
              label: t("label"),
              placeholder: t("placeholder"),
              hint: t("namesHint"),
              submit: t("submit"),
              failed: t("failed"),
              whenDisabled: t("listStillWorks"),
            }}
            maxLength={REPORT_QUESTION_MAX_LENGTH}
            isPending={ask.isPending}
            error={ask.error}
            onAsk={(question, onSettled) => {
              ask.mutate(question, { onSettled });
            }}
          />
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
