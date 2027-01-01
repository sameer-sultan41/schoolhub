"use client";

import { useCallback, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type GuardianRecord } from "@/services";
import { STUDENTS_QUERY_MODULE } from "@/services/modules/students/students-constant";

/** Opens a guardian's form from a row. The row lacks fields the form would then save as blank, so
 * the whole record is read first, each time. */
export function useGuardianEditor(onChanged: (id: string) => void) {
  const t = useTranslations("students.guardians");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const [guardian, setGuardian] = useState<GuardianRecord | null>(null);

  const { mutate, isPending } = useMutation({
    mutationFn: Services.guardians.fetchGuardianById,
    onSuccess: setGuardian,
    onError: (error) => {
      toast.error(resolveErrorMessage(error, tErrors, t("guardianLoadError")));
    },
  });
  const edit = useCallback(
    (id: string) => {
      if (!isPending) mutate(id);
    },
    [isPending, mutate],
  );

  return {
    guardian,
    edit,
    close: () => {
      setGuardian(null);
    },
    onSaved: ({ id }: GuardianRecord) => {
      onChanged(id);
      setGuardian(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.module(STUDENTS_QUERY_MODULE) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.module("guardians") });
    },
  };
}
