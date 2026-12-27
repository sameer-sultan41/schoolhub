"use client";

import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { ReportLoadError } from "@/features/reporting/shared/report-load-error";
import { ReportLoading } from "@/features/reporting/shared/report-loading";
import { useReportDefinition } from "@/features/reporting/shared/use-report-definition";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import { ReportRunner } from "./report-runner";

/** `/reports/{key}`: one report of the catalog. */
export function ReportRunnerScreen({ reportKey }: { reportKey: string }) {
  const t = useTranslations("reporting");
  const labels = useReportLabels();
  const definition = useReportDefinition(reportKey);

  function content() {
    if (definition.isPending) return <ReportLoading label={t("runner.loading")} />;
    if (definition.isError) {
      return (
        <ReportLoadError
          error={definition.error}
          fallback={t("runner.loadError")}
          onRetry={() => {
            void definition.refetch();
          }}
        />
      );
    }
    return <ReportRunner definition={definition.data} />;
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading
          title={definition.data ? labels.title(definition.data) : t("catalog.title")}
          description={definition.data && labels.description(definition.data)}
        />
      </Toolbar>
      {content()}
    </>
  );
}
