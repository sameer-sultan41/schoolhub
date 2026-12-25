"use client";

import { useTranslations } from "next-intl";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@schoolhub/ui";
import { EllipsisVertical } from "lucide-react";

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
  if (actions.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          mode="icon"
          size="sm"
          aria-label={t("list.rowActions", { document: documentName(document) })}
        >
          <EllipsisVertical className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action}
            onSelect={() => {
              onAction(action, document);
            }}
          >
            {t(`actions.${action}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
