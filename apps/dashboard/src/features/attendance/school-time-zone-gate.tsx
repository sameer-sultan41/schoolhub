"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Skeleton } from "@schoolhub/ui";

import { useSchoolTimeZone } from "@/hooks/use-school-time-zone";

/**
 * Waits for the school's time zone before rendering a screen that opens on today's date: the API
 * takes the school's date as today, so opening on another would ask for the wrong register first.
 * A viewer who can't read the zone gets `undefined`, which `todayInZone` reads as the browser's.
 * The first answer holds until the screen closes: a later read must neither unmount the screen
 * nor move its date, or marks not yet saved would be lost.
 */
export function SchoolTimeZoneGate({
  children,
}: {
  children: (timeZone: string | undefined) => ReactNode;
}) {
  const t = useTranslations("common");
  const { timeZone, isSettled } = useSchoolTimeZone();
  const [settled, setSettled] = useState<{ timeZone: string | undefined } | null>(null);
  if (settled === null && isSettled) setSettled({ timeZone });
  if (settled === null) {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{t("loading")}</span>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  return children(settled.timeZone);
}
