"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { feeInvoicePath } from "@/config/paths";
import { enumLabel } from "@/lib/enum-label";
import type { VoucherRunSkip } from "@/services";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import { voucherRunResult } from "@/services/modules/vouchers/vouchers-helper";
import { VOUCHER_RUN_SKIP_LABEL_KEY } from "@/features/fees/shared/voucher-labels";

/**
 * A finished run, from the job's own counts. A run that stopped after issuing keeps its counts
 * and says to run it again. The job's raw `error` is never shown (L153).
 */
export function VoucherRunOutcome({ job }: { job: BackgroundJobRecord }) {
  const t = useTranslations("fees.payments.vouchers.run");
  const result = voucherRunResult(job.result);
  const hasFailed = job.status === "failed";
  const printed = (result?.issued ?? 0) + (result?.reprinted ?? 0);

  return (
    <div className="space-y-4 text-sm">
      {hasFailed && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t(printed > 0 ? "stopped" : "failed")}</AlertDescription>
        </Alert>
      )}
      {result && (
        <div role="status" className="space-y-1">
          {!hasFailed && printed === 0 && (
            <p className="font-medium text-foreground">{t("nothingPrinted")}</p>
          )}
          <p>{t("issued", { count: result.issued })}</p>
          <p>{t("reprinted", { count: result.reprinted })}</p>
          <p>{t("skipped", { count: result.skipped })}</p>
        </div>
      )}
      {result && result.skippedInvoices.length > 0 && (
        <SkippedInvoices skips={result.skippedInvoices} total={result.skipped} />
      )}
    </div>
  );
}

function SkippedInvoices({ skips, total }: { skips: VoucherRunSkip[]; total: number }) {
  const t = useTranslations("fees.payments.vouchers.run");
  const unlisted = total - skips.length;

  return (
    <div className="space-y-2">
      <h3 className="font-medium text-foreground">{t("skippedTitle")}</h3>
      <ul className="space-y-2">
        {skips.map((skip) => (
          <li key={skip.invoice_id}>
            <Link
              href={feeInvoicePath(skip.invoice_id)}
              className="font-medium text-foreground hover:text-primary hover:underline"
            >
              {skip.invoice_no}
            </Link>
            <p className="text-muted-foreground">
              {enumLabel(t, VOUCHER_RUN_SKIP_LABEL_KEY, skip.reason)}
              {skip.consumer_number && ` ${t("openVoucher", { number: skip.consumer_number })}`}
            </p>
          </li>
        ))}
      </ul>
      {unlisted > 0 && <p className="text-muted-foreground">{t("more", { count: unlisted })}</p>}
    </div>
  );
}
