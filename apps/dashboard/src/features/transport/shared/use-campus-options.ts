"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";

import { useCampuses } from "@/hooks/use-reference-data";
import { EMPTY_VALUE } from "@/lib/constants";

/** The campuses a transport filter or form offers, and a record's campus by name: one with no
 * campus is shared by all of them. */
export function useCampusOptions() {
  const t = useTranslations("transport.fields");
  const { data: campuses } = useCampuses();
  const shared = t("allCampuses");

  return useMemo(() => {
    const options = campuses ?? [];
    const names = new Map(options.map((campus) => [campus.id, campus.name]));
    return {
      options,
      campusName: (campusId: string | null | undefined) =>
        campusId ? (names.get(campusId) ?? EMPTY_VALUE) : shared,
    };
  }, [campuses, shared]);
}
