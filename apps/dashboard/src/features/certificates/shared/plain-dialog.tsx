"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";

export interface PlainDialogProps {
  title: string;
  onClose: () => void;
  /** The way out's text: "Close" when left out, "Cancel" beside an action. */
  closeLabel?: string;
  children: ReactNode;
  /** A button after Close. */
  action?: ReactNode;
  /** Refuses to close while the action waits for its answer. */
  isPending?: boolean;
}

/** A dialog without a form: a loading state, a result, a confirmation that ends in one. Mounted
 * only while open. */
export function PlainDialog({
  title,
  onClose,
  closeLabel,
  children,
  action,
  isPending = false,
}: PlainDialogProps) {
  const tCommon = useTranslations("common");

  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => {
        if (!open && !isPending) onClose();
      }}
    >
      <ResponsiveDialogContent
        className="max-w-lg"
        closeLabel={tCommon("close")}
        showCloseButton={!isPending}
      >
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{title}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody className="max-h-[65vh] space-y-4 overflow-y-auto pe-1">
          {children}
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button type="button" variant="outline" disabled={isPending} onClick={onClose}>
            {closeLabel ?? tCommon("close")}
          </Button>
          {action}
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
