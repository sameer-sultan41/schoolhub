"use client";

import { useCallback, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { STUDENTS_QUERY_MODULE } from "@/services/modules/students/students-constant";
import { toStudentRow } from "@/services/modules/students/students-helper";
import type { StudentRow } from "@/services/modules/students/students-type";

/** Opens a child's record from a guardian's row, by id: a link would put their name in a URL. */
export function useOpenedStudent() {
  const t = useTranslations("students.detail");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const [student, setStudent] = useState<StudentRow | null>(null);

  const { mutate, isPending } = useMutation({
    mutationFn: Services.students.fetchStudentById,
    onSuccess: (record) => {
      setStudent(toStudentRow(record));
    },
    onError: (error) => {
      toast.error(resolveErrorMessage(error, tErrors, t("loadError")));
    },
  });
  const open = useCallback(
    (id: string) => {
      if (!isPending) mutate(id);
    },
    [isPending, mutate],
  );

  return {
    student,
    open,
    close: () => {
      setStudent(null);
      // Portal access can be switched on in there, which makes the guardian ready.
      void queryClient.invalidateQueries({ queryKey: queryKeys.module(STUDENTS_QUERY_MODULE) });
    },
  };
}
