"use client";

import Link from "next/link";
import { Badge, EmptyState } from "@schoolhub/ui";
import { Coins } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Paths } from "@/config/paths";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { FINE_STATUS_BADGE, FINE_STATUS_LABEL_KEY, FINE_TYPE_LABEL_KEY } from "./library-labels";
import { LibraryQuery } from "./library-query";
import { LibrarySection } from "./library-section";
import { useChildLibraryFines } from "./use-child-library";

interface FineListProps {
  studentId: string;
  /** Whether this viewer has the child's fees page, which a posted fine links to. */
  hasFeesPage: boolean;
}

/** One child's library fines. Read-only: a posted one is paid through the child's fees. */
export function FineList({ studentId, hasFeesPage }: FineListProps) {
  const t = useTranslations("portal.library");
  const locale = useLocale();
  const query = useChildLibraryFines(studentId);

  return (
    <LibrarySection title={t("fines.title")}>
      <LibraryQuery
        query={query}
        loadError={t("fines.loadError")}
        isEmpty={(fines) => fines.length === 0}
        empty={
          <EmptyState
            icon={Coins}
            title={t("fines.emptyTitle")}
            description={t("fines.emptyDescription")}
          />
        }
      >
        {(fines) => (
          <ul className="divide-y divide-border">
            {fines.map((fine) => (
              <li key={fine.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <p dir="auto" className="font-medium break-words text-foreground">
                    {fine.book_title}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {enumLabel(t, FINE_TYPE_LABEL_KEY, fine.fine_type)}
                  </p>
                  {fine.status === "posted" && hasFeesPage ? (
                    <Link
                      href={Paths.PORTAL_FEES(studentId)}
                      className="text-sm text-primary underline-offset-4 hover:underline"
                    >
                      {t("fines.viewFees")}
                    </Link>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <span className="text-sm font-medium tabular-nums">
                    {formatMoney(locale, fine.amount)}
                  </span>
                  <Badge
                    variant={enumBadge(FINE_STATUS_BADGE, fine.status, "secondary")}
                    appearance="light"
                    size="sm"
                  >
                    {enumLabel(t, FINE_STATUS_LABEL_KEY, fine.status)}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </LibraryQuery>
    </LibrarySection>
  );
}
