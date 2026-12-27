"use client";

import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { resolveErrorMessage } from "@/lib/error-message";
import { downloadFile } from "@/lib/helpers";

/** Asks for a record's link when it is wanted, as links expire, and opens it. */
export function useRecordDownload(fetchUrl: (id: string) => Promise<string>) {
  const t = useTranslations("staff.records");
  const tErrors = useTranslations("errors");

  return useMutation({
    mutationFn: ({ id }: { id: string; title: string }) => fetchUrl(id),
    onSuccess: (url, { title }) => {
      downloadFile(url, title);
    },
    onError: (error) => {
      toast.error(resolveErrorMessage(error, tErrors, t("downloadFailed")));
    },
  });
}
