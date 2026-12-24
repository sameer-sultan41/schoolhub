"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";

import { reportColumn } from "@/components/reports/report-column";
import { CertificateStatusBadges } from "@/features/certificates/registry/certificate-badges";
import {
  useCategoryLabel,
  useTemplateLocaleLabel,
} from "@/features/certificates/templates/template-labels";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { CertificateCategory, CertificateReportKind, CertificateReportRows } from "@/services";

/** Each kind's columns, typed on that kind's row. */
export type CertificateReportColumns = {
  [K in CertificateReportKind]: ColumnDef<CertificateReportRows[K]>[];
};

/** Every kind's columns. A report's dates are already the school's days. */
export function useCertificateReportColumns(): CertificateReportColumns {
  const t = useTranslations("certificates.reports.columns");
  const locale = useLocale();
  const categoryLabel = useCategoryLabel();
  const localeLabel = useTemplateLocaleLabel();

  return useMemo<CertificateReportColumns>(() => {
    type Issuance = CertificateReportRows["issuance"];
    type Pending = CertificateReportRows["pending-ageing"];
    type Revocation = CertificateReportRows["revocations"];
    type Usage = CertificateReportRows["template-usage"];

    const day = (value: string) => formatDate(value, locale);
    const serial = <T extends { serial_number: string }>() =>
      reportColumn<T>("serial", t("serial"), (row) => <span dir="ltr">{row.serial_number}</span>);
    const category = <T extends { certificate_type: CertificateCategory }>() =>
      reportColumn<T>("category", t("category"), (row) => categoryLabel(row.certificate_type));
    const holder = <T extends { holder_name: string }>() =>
      reportColumn<T>("holder", t("holder"), (row) => row.holder_name || EMPTY_VALUE);
    const issuedOn = <T extends { issued_on: string }>() =>
      reportColumn<T>("issuedOn", t("issuedOn"), (row) => day(row.issued_on));

    return {
      issuance: [
        serial<Issuance>(),
        category<Issuance>(),
        holder<Issuance>(),
        issuedOn<Issuance>(),
        reportColumn<Issuance>("issuedBy", t("issuedBy"), (row) => row.issued_by ?? EMPTY_VALUE),
        reportColumn<Issuance>("status", t("status"), (row) => (
          <CertificateStatusBadges validity={row.status} isDuplicate={row.is_duplicate} />
        )),
      ],
      "pending-ageing": [
        reportColumn<Pending>("template", t("template"), (row) => row.template_name),
        category<Pending>(),
        reportColumn<Pending>(
          "holder",
          t("holderPending"),
          (row) => row.holder_name || EMPTY_VALUE,
        ),
        reportColumn<Pending>("step", t("step"), (row) =>
          row.current_level === null
            ? EMPTY_VALUE
            : t("stepOf", { level: row.current_level, count: row.level_count }),
        ),
        reportColumn<Pending>("submittedOn", t("submittedOn"), (row) => day(row.submitted_on)),
        reportColumn<Pending>("daysWaiting", t("daysWaiting"), (row) => row.days_waiting),
      ],
      revocations: [
        serial<Revocation>(),
        category<Revocation>(),
        holder<Revocation>(),
        issuedOn<Revocation>(),
        reportColumn<Revocation>("revokedOn", t("revokedOn"), (row) => day(row.revoked_on)),
        reportColumn<Revocation>(
          "revokedBy",
          t("revokedBy"),
          (row) => row.revoked_by ?? EMPTY_VALUE,
        ),
        reportColumn<Revocation>("reason", t("reason"), (row) => (
          <span className="block min-w-48 whitespace-normal">{row.reason}</span>
        )),
      ],
      "template-usage": [
        reportColumn<Usage>("template", t("template"), (row) => (
          <>
            <span className="block">{row.template_name}</span>
            <span className="block text-xs text-muted-foreground" dir="ltr">
              {row.template_code}
            </span>
          </>
        )),
        category<Usage>(),
        reportColumn<Usage>("language", t("language"), (row) => localeLabel(row.locale)),
        reportColumn<Usage>("version", t("version"), (row) => row.version),
        reportColumn<Usage>("generated", t("generated"), (row) => row.generated_count),
        reportColumn<Usage>("issued", t("issued"), (row) => row.issued_count),
      ],
    };
  }, [t, locale, categoryLabel, localeLabel]);
}
