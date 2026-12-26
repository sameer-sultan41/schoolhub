"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import type { IssuedCertificate } from "@/services";
import { CertificateDetailSheet } from "./certificate-detail-sheet";
import { DuplicateDialog } from "./duplicate-dialog";
import type { CertificateAction, OnCertificateAction } from "./registry-permissions";
import { RegistryTable } from "./registry-table";
import { RevokeDialog } from "./revoke-dialog";
import { useDuplicateKeys } from "./use-duplicate-keys";

/** The certificate registry: the list, one certificate's sheet, and the dialogs both open. */
export function RegistryScreen() {
  const t = useTranslations("certificates.registry");
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{
    action: CertificateAction;
    certificate: IssuedCertificate;
  } | null>(null);
  const duplicateKeys = useDuplicateKeys();
  const closeDialog = () => {
    setDialog(null);
  };
  const openAction = useCallback<OnCertificateAction>((action, certificate) => {
    setDialog({ action, certificate });
  }, []);

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
      </Toolbar>
      <RegistryTable onOpen={setOpenedId} onAction={openAction} />
      <CertificateDetailSheet
        certificateId={openedId}
        onOpen={setOpenedId}
        onClose={() => {
          setOpenedId(null);
        }}
        onAction={openAction}
      />
      {dialog?.action === "duplicate" && (
        <DuplicateDialog
          certificate={dialog.certificate}
          keys={duplicateKeys}
          onClose={closeDialog}
        />
      )}
      {dialog?.action === "revoke" && (
        <RevokeDialog certificate={dialog.certificate} onClose={closeDialog} />
      )}
    </>
  );
}
