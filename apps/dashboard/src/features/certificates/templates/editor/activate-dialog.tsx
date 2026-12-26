"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { queryKeys } from "@/lib/query-client";
import { Services, type CertificateTemplate } from "@/services";
import {
  CERTIFICATE_ACTIVE_VERSION_RESOURCE,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";

interface ActivateDialogProps {
  template: CertificateTemplate;
  onClose: () => void;
  onActivated: (activated: CertificateTemplate, message: string) => void;
}

/** Confirms putting a draft into use, naming the version it replaces. Mounted only while open,
 * so each open looks that version up afresh. */
export function ActivateDialog({ template, onClose, onActivated }: ActivateDialogProps) {
  const t = useTranslations("certificates.templates.activate");
  const tCommon = useTranslations("common");
  const { code, locale } = template;
  const current = useQuery({
    queryKey: queryKeys.list(CERTIFICATES_QUERY_MODULE, CERTIFICATE_ACTIVE_VERSION_RESOURCE, {
      code,
      locale,
    }),
    queryFn: () => Services.certificates.fetchActiveVersion({ code, locale }),
    staleTime: 0,
  });
  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.certificates.activateTemplate(template.id),
    onSuccess: (activated) => {
      onClose();
      onActivated(activated, t("done", { name: activated.name, version: activated.version }));
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  function replacementText() {
    if (current.isFetching) return t("checking");
    if (current.isError) return t("checkFailed");
    if (!current.data) return t("replacesNothing");
    return t("replaces", { name: current.data.name, version: current.data.version });
  }

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title", { name: template.name, version: template.version })}
      description={replacementText()}
      confirmLabel={t("confirm")}
      isPending={isPending}
      // The person must have been told what is replaced before they can confirm it.
      isConfirmDisabled={current.isFetching}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
