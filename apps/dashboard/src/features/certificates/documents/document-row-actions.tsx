"use client";

import { useTranslations } from "next-intl";

import { RowMenu } from "@/features/certificates/shared/row-menu";
import { useDocumentName } from "@/features/certificates/shared/use-document-name";
import type { CertificateDocumentRow } from "@/services";
import type { DocumentAction, OnDocumentAction } from "./document-actions";

export interface DocumentRowActionsProps {
  document: CertificateDocumentRow;
  actions: readonly DocumentAction[];
  onAction: OnDocumentAction;
}

/** A row's menu of the actions allowed on it, or nothing when there are none. */
export function DocumentRowActions({ document, actions, onAction }: DocumentRowActionsProps) {
  const t = useTranslations("certificates.documents");
  const documentName = useDocumentName();

  return (
    <RowMenu
      label={t("list.rowActions", { document: documentName(document) })}
      actions={actions}
      actionLabel={(action) => t(`actions.${action}`)}
      onAction={(action) => {
        onAction(action, document);
      }}
    />
  );
}
