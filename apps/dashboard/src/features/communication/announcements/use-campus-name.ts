"use client";

import { useCallback, useMemo } from "react";
import { useTranslations } from "next-intl";

import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { EMPTY_VALUE } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";

/** An announcement's campus in words: "All campuses" for `null`, the campus's name when the
 * viewer can read campuses (`school.campus.view`, L55), else a dash. */
export function useCampusName(): (campusId: string | null | undefined) => string {
  const t = useTranslations("communication.announcements");
  const { data: user } = useCurrentUser();
  const campuses = useCampuses({ enabled: hasPermission(user, "school.campus.view") });
  const names = useMemo(
    () => new Map((campuses.data ?? []).map((campus) => [campus.id, campus.name])),
    [campuses.data],
  );
  return useCallback(
    (campusId) => (campusId ? (names.get(campusId) ?? EMPTY_VALUE) : t("allCampuses")),
    [names, t],
  );
}
