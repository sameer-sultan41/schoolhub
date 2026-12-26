"use client";

import { useTranslations } from "next-intl";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@schoolhub/ui";
import { Braces } from "lucide-react";

import type { CertificateMergeFieldValue } from "@/services/modules/certificates/certificates.schema";

interface MergeFieldPickerProps {
  /** The record fields the template's subject has. */
  recordFields: readonly CertificateMergeFieldValue[];
  /** The fields this template declares for a person to fill in. */
  manualFields: readonly CertificateMergeFieldValue[];
  onPick: (field: CertificateMergeFieldValue) => void;
  /** Puts focus and the cursor back in the wording once the menu has closed. */
  onClosed: () => void;
}

export function MergeFieldPicker({
  recordFields,
  manualFields,
  onPick,
  onClosed,
}: MergeFieldPickerProps) {
  const t = useTranslations("certificates.templates.picker");

  const items = (fields: readonly CertificateMergeFieldValue[]) =>
    fields.map((field) => (
      <DropdownMenuItem
        key={field.key}
        onSelect={() => {
          onPick(field);
        }}
      >
        {field.label || field.key}
      </DropdownMenuItem>
    ));

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={recordFields.length + manualFields.length === 0}
        >
          <Braces aria-hidden="true" />
          {t("insert")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-h-80 overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        {recordFields.length > 0 && <DropdownMenuLabel>{t("recordFields")}</DropdownMenuLabel>}
        {items(recordFields)}
        {recordFields.length > 0 && manualFields.length > 0 && <DropdownMenuSeparator />}
        {manualFields.length > 0 && <DropdownMenuLabel>{t("manualFields")}</DropdownMenuLabel>}
        {items(manualFields)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
