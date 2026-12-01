"use client";

import { useMemo } from "react";

import { useCurrentUser } from "@/hooks/use-current-user";
import { useClasses } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";

/**
 * The active classes an audience form picks from, read only with `school.class.view` (L55), and
 * their ids once loaded (`undefined` until then, or without the key): a save leaves a saved class
 * that is no longer active out of the audience it sends.
 */
export function useActiveClasses() {
  const { data: user } = useCurrentUser();
  const canReadClasses = hasPermission(user, "school.class.view");
  const classes = useClasses({ isActive: true, enabled: canReadClasses });
  const activeClassIds = useMemo(
    () => (classes.data ? new Set(classes.data.map((schoolClass) => schoolClass.id)) : undefined),
    [classes.data],
  );
  return { canReadClasses, activeClassIds };
}
