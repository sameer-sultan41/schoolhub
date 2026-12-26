"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { useDocumentName } from "@/features/certificates/shared/use-document-name";
import {
  useCategoryLabel,
  useSubjectLabel,
} from "@/features/certificates/templates/template-labels";
import type { CertificateDocumentRow } from "@/services";

export interface DocumentCellProps {
  document: CertificateDocumentRow;
  /** Opens the document's sheet. */
  onOpen: (id: string) => void;
}

/** What a document is, as the button that opens it. */
export function DocumentCell({ document, onOpen }: DocumentCellProps) {
  const t = useTranslations("certificates.documents.list");
  const documentName = useDocumentName();
  const categoryLabel = useCategoryLabel();
  return (
    <div>
      <Button
        variant="ghost"
        className="h-auto p-0 text-start font-medium whitespace-normal hover:underline"
        aria-label={t("openRow", { document: documentName(document) })}
        onClick={() => {
          onOpen(document.id);
        }}
      >
        {document.template_name}
      </Button>
      <p className="text-xs text-muted-foreground">{categoryLabel(document.category)}</p>
    </div>
  );
}

/** Whom a document is about. */
export function PersonCell({ document }: { document: CertificateDocumentRow }) {
  const subjectLabel = useSubjectLabel();
  return (
    <div>
      {document.subject_name && <p>{document.subject_name}</p>}
      <p className="text-xs text-muted-foreground">{subjectLabel(document.subject_type)}</p>
    </div>
  );
}
