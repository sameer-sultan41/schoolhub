"use client";

import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { useCategoryLabel } from "@/features/certificates/templates/template-labels";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { CertificateDocument, CertificateTemplateRow } from "@/services";
import { mergeFieldLabel } from "@/services/modules/certificate-documents/certificate-documents-helper";
import { DocumentChain } from "./document-chain";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words whitespace-pre-wrap text-foreground">
        {children}
      </dd>
    </div>
  );
}

export interface DocumentDetailBodyProps {
  document: CertificateDocument;
  /** The template's fields, for their labels; without them each is named from its key. */
  mergeFields: CertificateTemplateRow["merge_fields"];
}

/** Why a document stopped, what it still needs, what it prints and how far its approval is. */
export function DocumentDetailBody({ document, mergeFields }: DocumentDetailBodyProps) {
  const t = useTranslations("certificates.documents");
  const locale = useLocale();
  const categoryLabel = useCategoryLabel();
  const { status, missing_fields: missing } = document;
  const printed = Object.entries(document.merge_data);

  return (
    <>
      {status === "rejected" && (
        <Alert variant="destructive" appearance="light">
          <AlertDescription>
            {t("detail.rejected", { reason: document.rejection_reason })}
          </AlertDescription>
        </Alert>
      )}
      {status === "cancelled" && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>
            {document.cancel_reason
              ? t("detail.cancelled", { reason: document.cancel_reason })
              : t("detail.cancelledNoReason")}
          </AlertDescription>
        </Alert>
      )}
      {status === "draft" && missing.length > 0 && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>
            {t("missing.notice", {
              count: missing.length,
              fields: missing.map((key) => mergeFieldLabel(key, mergeFields)).join(", "),
            })}
          </AlertDescription>
        </Alert>
      )}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
        <Fact label={t("fields.category")}>{categoryLabel(document.category)}</Fact>
        <Fact label={t("fields.source")}>
          {t(document.requested_in_portal ? "requestedInPortal" : "preparedByOffice")}
        </Fact>
        <Fact label={t("fields.createdAt")}>{formatDate(document.created_at, locale)}</Fact>
        {document.approved_at && (
          <Fact label={t("fields.approvedAt")}>{formatDate(document.approved_at, locale)}</Fact>
        )}
        <Fact label={t("fields.purpose")}>{document.purpose || EMPTY_VALUE}</Fact>
      </dl>
      {printed.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-foreground">{t("detail.printed")}</h3>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
            {printed.map(([key, value]) => (
              <Fact key={key} label={mergeFieldLabel(key, mergeFields)}>
                {value || EMPTY_VALUE}
              </Fact>
            ))}
          </dl>
        </section>
      )}
      {document.approvals.length > 0 && (
        <DocumentChain steps={document.approvals} status={status} />
      )}
      {document.approvals.length === 0 && document.approved_at && (
        <p className="text-sm text-muted-foreground">{t("detail.noApprovalNeeded")}</p>
      )}
    </>
  );
}
