"use client";

import { useMutation } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@schoolhub/ui";
import { Sparkles } from "lucide-react";

import { HrAiLabel } from "@/features/hr/shared/hr-ai-label";
import { isModuleDisabled } from "@/features/hr/shared/is-module-disabled";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { formatDecimal } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import { Services, type HrReportQuery } from "@/services";
import {
  HR_SUMMARY_DATE_FACTS,
  HR_SUMMARY_FACT_KEYS,
} from "@/services/modules/hr-reports/hr-reports-constant";

export interface HrReportSummaryPanelProps {
  /** The report on screen; the panel is keyed by it, so a new report starts with no summary. */
  report: HrReportQuery;
  /** Told when the API says the school has AI summaries off: the screen stops offering them. */
  onDisabled: () => void;
}

/**
 * The AI summary of the report on screen (AI-HRL-03), asked for on demand. It is labelled
 * AI-generated and read-only: HR reads it here and nothing publishes it (invariant 5). A refusal
 * for the feature being off hides the panel; any other failure says why.
 */
export function HrReportSummaryPanel({ report, onDisabled }: HrReportSummaryPanelProps) {
  const t = useTranslations("hr.summary");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const summarize = useMutation({
    mutationFn: () => Services.hrReports.summarizeHrReport(report),
    onError: (error) => {
      if (isModuleDisabled(error)) onDisabled();
    },
  });

  if (summarize.isError && isModuleDisabled(summarize.error)) return null;
  const result = summarize.data;
  // Only facts with a message are shown, in the list's order; an unknown key is left out.
  const facts = result
    ? HR_SUMMARY_FACT_KEYS.flatMap((key) => {
        const value = result.summary.facts[key];
        if (value === undefined) return [];
        const shown = HR_SUMMARY_DATE_FACTS.includes(key)
          ? formatDate(value, locale)
          : formatDecimal(locale, value, 1);
        return [{ key, label: t(`facts.${key}`), value: shown }];
      })
    : [];

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CardTitle>{t("title")}</CardTitle>
          <HrAiLabel kind="readOnly" />
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={summarize.isPending}
          onClick={() => {
            summarize.mutate();
          }}
        >
          <Sparkles aria-hidden="true" />
          {summarize.isPending ? t("running") : result ? t("again") : t("run")}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {summarize.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              {resolveErrorMessage(
                foldUnknownFieldErrors(summarize.error),
                tErrors,
                t("failed"),
                NON_FIELD,
              )}
            </AlertDescription>
          </Alert>
        )}
        {result?.budgetWarning && (
          <Alert variant="warning">
            <AlertDescription>{t("budgetWarning")}</AlertDescription>
          </Alert>
        )}
        {result ? (
          <>
            <p className="text-sm whitespace-pre-line text-foreground">{result.summary.summary}</p>
            {facts.length > 0 && (
              <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                {facts.map(({ key, label, value }) => (
                  <div key={key} className="flex gap-2">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="text-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        ) : (
          !summarize.isError && <p className="text-sm text-muted-foreground">{t("hint")}</p>
        )}
      </CardContent>
    </Card>
  );
}
