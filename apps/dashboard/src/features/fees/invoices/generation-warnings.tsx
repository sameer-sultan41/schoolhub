"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { PermissionKey } from "@schoolhub/types";
import { Alert, AlertContent, AlertDescription, Button } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { ROUTE_KEYS, TRANSPORT_SETTINGS_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import type { GenerateInvoicesWarning } from "@/services/modules/fee-invoices/fee-invoices-type";

interface WarningText {
  messageKey: string;
  /** Where to put it right, for someone who may open it. */
  linkKey: string;
  href: string;
  permission: PermissionKey;
}

/** By `source.code`. One this list does not have is not shown. */
const WARNING_TEXTS = new Map<string, WarningText>([
  [
    "transport.no_fee_head",
    {
      messageKey: "invoices.generate.warnings.transportNoFeeHead",
      linkKey: "invoices.generate.warnings.openTransportSettings",
      href: Paths.TRANSPORT_SETTINGS,
      permission: TRANSPORT_SETTINGS_KEYS.view,
    },
  ],
  [
    "transport.no_price",
    {
      messageKey: "invoices.generate.warnings.transportNoPrice",
      linkKey: "invoices.generate.warnings.openTransportRoutes",
      href: Paths.TRANSPORT_ROUTES,
      permission: ROUTE_KEYS.view,
    },
  ],
  [
    "transport.passed_over",
    {
      messageKey: "invoices.generate.warnings.transportPassedOver",
      linkKey: "invoices.generate.warnings.openStudentCharges",
      href: Paths.FEES_CHARGES,
      permission: "fees.charge.view",
    },
  ],
]);

/** What the run left unbilled, and where to fix it. */
export function GenerationWarnings({ warnings }: { warnings: GenerateInvoicesWarning[] }) {
  const t = useTranslations("fees");
  const { data: user } = useCurrentUser();

  return warnings.map(({ source, code, count }) => {
    const key = `${source}.${code}`;
    const text = WARNING_TEXTS.get(key);
    if (!text) return null;
    return (
      <Alert key={key} variant="warning" appearance="light">
        <AlertContent>
          <AlertDescription>{t(text.messageKey, { count })}</AlertDescription>
          {hasPermission(user, text.permission) && (
            <Button variant="outline" size="sm" asChild>
              <Link href={text.href}>{t(text.linkKey)}</Link>
            </Button>
          )}
        </AlertContent>
      </Alert>
    );
  });
}
