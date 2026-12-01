"use client";

import { useCallback, useMemo } from "react";
import { useTranslations } from "next-intl";

import { useCurrentUser } from "@/hooks/use-current-user";
import { useClasses } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";
import type { AudienceFilter, CommunicationAudienceType } from "@/services";

export interface AudienceRecord {
  audience_type?: CommunicationAudienceType;
  audience_filter?: AudienceFilter | null;
}

/** A translator scoped to `communication.audience`. */
type AudienceTranslator = ReturnType<typeof useTranslations>;

/**
 * Who an audience reaches, in words: "All staff", "Guardians of Class 6, Class 7". A class or
 * section audience names the guardians of those students, as `audience.py` resolves it (§8).
 * Classes are named when every one is known, else counted; sections are counted.
 */
export function describeAudience(
  record: AudienceRecord,
  classNames: ReadonlyMap<string, string>,
  t: AudienceTranslator,
): string {
  const type = record.audience_type ?? "all";
  if (type === "class") {
    const ids = record.audience_filter?.class_ids ?? [];
    const names = ids.map((id) => classNames.get(id));
    if (names.length > 0 && names.every((name) => name !== undefined)) {
      return t("summary.classNames", { names: names.join(", ") });
    }
    return t("summary.classCount", { count: ids.length });
  }
  if (type === "section") {
    return t("summary.sectionCount", { count: record.audience_filter?.section_ids?.length ?? 0 });
  }
  return t(`summary.${type}`);
}

/** `describeAudience` bound to the school's classes (every class, so an inactive one still has
 * its name), read only with `school.class.view` (L55); without it, classes are counted. */
export function useDescribeAudience(): (record: AudienceRecord) => string {
  const t = useTranslations("communication.audience");
  const { data: user } = useCurrentUser();
  const classes = useClasses({ enabled: hasPermission(user, "school.class.view") });
  const classNames = useMemo(
    () => new Map((classes.data ?? []).map((schoolClass) => [schoolClass.id, schoolClass.name])),
    [classes.data],
  );
  return useCallback((record) => describeAudience(record, classNames, t), [classNames, t]);
}
