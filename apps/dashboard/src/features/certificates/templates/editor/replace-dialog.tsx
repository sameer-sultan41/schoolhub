"use client";

import { useTranslations } from "next-intl";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";

interface ReplaceDialogProps {
  open: boolean;
  title: string;
  description: string;
  onClose: () => void;
  onReplace: () => void;
}

/** Asks before something else takes the place of what the template form holds. */
export function ReplaceDialog({
  open,
  title,
  description,
  onClose,
  onReplace,
}: ReplaceDialogProps) {
  const t = useTranslations("certificates.templates.actions");
  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      title={title}
      description={description}
      confirmLabel={t("replace")}
      isPending={false}
      onConfirm={() => {
        onClose();
        onReplace();
      }}
    />
  );
}
