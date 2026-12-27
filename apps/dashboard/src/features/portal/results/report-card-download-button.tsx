"use client";

import { useTranslations } from "next-intl";

import { PortalDownloadButton } from "@/features/portal/portal-download-button";
import { downloadFile } from "@/lib/helpers";
import { Services, type ReportCardRecord } from "@/services";
import { reportCardFilename } from "@/services/modules/report-cards/report-cards-helper";

/** The report card's PDF, through a signed link fetched on click. `onFailed` reads the cards
 * again: a new version published since the page loaded makes this card's id a 404. */
export function ReportCardDownloadButton({
  card,
  examName,
  onFailed,
}: {
  card: ReportCardRecord;
  examName: string;
  onFailed: () => void;
}) {
  const t = useTranslations("portal.results.reportCard");

  return (
    <PortalDownloadButton
      label={t("downloadFor", { exam: examName })}
      text={t("download")}
      failedMessage={t("downloadFailed")}
      download={async () => {
        try {
          downloadFile(
            await Services.reportCards.fetchReportCardDownloadUrl(card.id),
            reportCardFilename(card),
          );
        } catch (error) {
          onFailed();
          throw error;
        }
      }}
    />
  );
}
