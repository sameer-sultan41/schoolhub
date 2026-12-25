"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { AuthenticatedUser } from "@schoolhub/types";

import { Paths, studentStatementPath } from "@/config/paths";
import { FINES_TAB_ID } from "@/features/fees/grants/grants-constant";
import { STATEMENT_VIEW_PERMISSION } from "@/features/fees/statement/statement-link";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";

/** Where the viewer can see a student's posted fines: the fees fines list, else the statement.
 * `null` for a viewer who can open neither. */
function feesPath(user: AuthenticatedUser | undefined, studentId: string): string | null {
  if (hasPermission(user, "fees.fine.view")) {
    const query = new URLSearchParams({ tab: FINES_TAB_ID, student: studentId });
    return `${Paths.FEES_GRANTS}?${query.toString()}`;
  }
  return hasPermission(user, STATEMENT_VIEW_PERMISSION) ? studentStatementPath(studentId) : null;
}

export interface PostedFineLinkProps {
  studentId: string;
  studentName: string;
}

/** A posted fine's way to the student's fines in Fees & Finance, which owns it from then on. */
export function PostedFineLink({ studentId, studentName }: PostedFineLinkProps) {
  const t = useTranslations("library");
  const { data: user } = useCurrentUser();
  const href = feesPath(user, studentId);
  if (href === null) return null;

  return (
    <Link
      href={href}
      className="text-sm text-primary hover:underline"
      aria-label={t("fines.viewInFeesRow", { name: studentName })}
    >
      {t("fines.viewInFees")}
    </Link>
  );
}
