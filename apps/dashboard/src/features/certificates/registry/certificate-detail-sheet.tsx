"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Skeleton } from "@schoolhub/ui";

import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetFooter,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { resolveErrorMessage } from "@/lib/error-message";
import { ApiError } from "@/services";
import { CertificateBadges } from "./certificate-badges";
import { CertificateDetailBody } from "./certificate-detail-body";
import { allowedCertificateActions, type OnCertificateAction } from "./registry-permissions";
import { useCertificate } from "./use-certificate";

export interface CertificateDetailSheetProps {
  /** The certificate to show; `null` closes the sheet. */
  certificateId: string | null;
  onOpen: (id: string) => void;
  onClose: () => void;
  onAction: OnCertificateAction;
}

/** One issued certificate in full, and what can be done to it. */
export function CertificateDetailSheet({
  certificateId,
  onOpen,
  onClose,
  onAction,
}: CertificateDetailSheetProps) {
  const t = useTranslations("certificates.registry");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  const query = useCertificate(certificateId);
  // A refetch's 404 leaves the copy read before it in the cache; it is no longer the viewer's.
  const isGone = query.error instanceof ApiError && query.error.status === 404;
  const certificate = isGone ? undefined : query.data;
  const actions = certificate ? allowedCertificateActions(currentUser, certificate) : [];

  function body(): ReactNode {
    if (certificate) return <CertificateDetailBody certificate={certificate} onOpen={onOpen} />;
    if (isGone) {
      return (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{t("detail.notFound")}</AlertDescription>
        </Alert>
      );
    }
    if (query.isError) {
      return (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{resolveErrorMessage(query.error, tErrors, t("detail.loadError"))}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void query.refetch();
              }}
            >
              {tCommon("retry")}
            </Button>
          </AlertDescription>
        </Alert>
      );
    }
    return <Skeleton className="h-48 w-full" />;
  }

  return (
    <ResponsiveSheet
      open={certificateId !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <ResponsiveSheetContent
        closeLabel={tCommon("close")}
        className="gap-0 p-0 sm:w-[480px] sm:max-w-none"
      >
        <div className="flex flex-col gap-1.5 border-b border-border px-6 py-5 pe-14">
          <ResponsiveSheetTitle className="text-lg font-semibold">
            {certificate ? <span dir="ltr">{certificate.serial_number}</span> : t("detail.title")}
          </ResponsiveSheetTitle>
          {certificate?.holder_name && (
            <p className="text-sm text-muted-foreground">{certificate.holder_name}</p>
          )}
          {certificate && <CertificateBadges certificate={certificate} />}
        </div>
        <ResponsiveSheetBody className="flex min-h-0 grow flex-col gap-6 overflow-y-auto px-6 py-5">
          {body()}
        </ResponsiveSheetBody>
        {certificate && actions.length > 0 && (
          <ResponsiveSheetFooter className="flex-row flex-wrap justify-end gap-2 border-t border-border px-6 py-4 sm:space-x-0">
            {actions.map((action) => (
              <Button
                key={action}
                variant="outline"
                onClick={() => {
                  onAction(action, certificate);
                }}
              >
                {t(`actions.${action}`)}
              </Button>
            ))}
          </ResponsiveSheetFooter>
        )}
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
