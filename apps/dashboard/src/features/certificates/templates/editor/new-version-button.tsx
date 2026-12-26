"use client";

import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { toast } from "sonner";

import { certificateTemplatePath } from "@/config/paths";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { Services } from "@/services";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";

/** Copies a version that can no longer be edited into a new draft, and opens that draft. */
export function NewVersionButton({ templateId }: { templateId: string }) {
  const t = useTranslations("certificates.templates");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const invalidateCertificates = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const newVersion = useMutation({
    mutationFn: () => Services.certificates.startNewVersion(templateId),
    onSuccess: (draft) => {
      invalidateCertificates();
      toast.success(t("versionStarted", { version: draft.version }));
      router.push(certificateTemplatePath(draft.id));
    },
    onError: (error) => {
      toast.error(
        resolveErrorMessage(
          foldUnknownFieldErrors(error),
          tErrors,
          tCommon("submitFailed"),
          NON_FIELD,
        ),
      );
    },
  });

  return (
    <Button
      variant="primary"
      onClick={() => {
        newVersion.mutate();
      }}
      isLoading={newVersion.isPending}
      loadingLabel={t("actions.newVersion")}
    >
      {t("actions.newVersion")}
    </Button>
  );
}
