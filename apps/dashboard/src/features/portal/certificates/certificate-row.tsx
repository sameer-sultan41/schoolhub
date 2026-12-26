"use client";

import { useLocale, useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { PortalDownloadButton } from "@/features/portal/portal-download-button";
import { useSchoolDate } from "@/hooks/use-school-time-zone";
import { downloadFile, formatDate } from "@/lib/helpers";
import { Services, type MyCertificate } from "@/services";
import {
  certificateState,
  isBeingPrepared,
} from "@/services/modules/my-certificates/my-certificates-helper";
import { CertificateStateBadge } from "./certificate-state-badge";
import { useInvalidateChildCertificates } from "./use-child-certificates";

export interface CertificateRowProps {
  certificate: MyCertificate;
  onCancel: (certificate: MyCertificate) => void;
}

/** One certificate: where it stands, the office's reason when it ended the request, and its PDF. */
export function CertificateRow({ certificate, onCancel }: CertificateRowProps) {
  const t = useTranslations("portal.certificates");
  const locale = useLocale();
  const schoolDate = useSchoolDate();
  const invalidate = useInvalidateChildCertificates();
  const state = certificateState(certificate);
  const name = certificate.template_name;
  // Every certificate not issued yet is the viewer's own request.
  const date = certificate.issued_on
    ? formatDate(certificate.issued_on, locale)
    : schoolDate(certificate.created_at);

  const notes: string[] = [];
  if (certificate.purpose) notes.push(t("purposeLine", { purpose: certificate.purpose }));
  if (state === "rejected" && certificate.rejection_reason) {
    notes.push(t("rejectedBecause", { reason: certificate.rejection_reason }));
  }
  if (state === "cancelled" && certificate.cancel_reason) {
    notes.push(t("cancelledBecause", { reason: certificate.cancel_reason }));
  }
  if (state === "revoked") notes.push(t("revokedNote"));
  if (isBeingPrepared(certificate)) notes.push(t("preparing"));

  async function download() {
    try {
      downloadFile(await Services.myCertificates.fetchMyCertificateDownloadUrl(certificate.id));
    } catch (error) {
      // The school may have revoked it since the list was read.
      invalidate();
      throw error;
    }
  }

  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3">
      <div className="min-w-0 space-y-1 break-words">
        <p className="font-medium text-foreground">{name}</p>
        <p className="text-xs text-muted-foreground">
          {t(certificate.issued_on ? "issuedOn" : "requestedOn", { date })}
        </p>
        {notes.map((note) => (
          <p key={note} className="text-sm text-foreground">
            {note}
          </p>
        ))}
        {certificate.can_download && (
          <PortalDownloadButton
            label={t("downloadNamed", { name, date })}
            text={t("download")}
            failedMessage={t("downloadFailed")}
            download={download}
          />
        )}
      </div>
      <div className="flex flex-col items-end gap-2">
        <CertificateStateBadge state={state} />
        {state === "draft" && (
          <Button
            variant="outline"
            size="sm"
            aria-label={t("cancel.openNamed", { name })}
            onClick={() => {
              onCancel(certificate);
            }}
          >
            {t("cancel.open")}
          </Button>
        )}
      </div>
    </li>
  );
}
