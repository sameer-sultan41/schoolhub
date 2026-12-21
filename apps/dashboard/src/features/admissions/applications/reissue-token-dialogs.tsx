"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { Button, Input } from "@schoolhub/ui";

import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { Services } from "@/services";

/** A QR code's side, in CSS pixels: large enough for a phone camera at arm's length. */
const QR_SIZE = 176;

export interface ReissueTokenDialogsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicationId: string;
}

/**
 * Issues a new tracking link in two steps: a confirm that warns the old link stops working,
 * then the new link as text and a QR code, shown once. The link lives only in this component's
 * state and its mutation is not cached (`gcTime: 0`), so closing the dialog drops it for good.
 * Mounted only while open.
 */
export function ReissueTokenDialogs({
  open,
  onOpenChange,
  applicationId,
}: ReissueTokenDialogsProps) {
  const t = useTranslations("admissions.applications.reissue");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();

  const mutation = useMutation({
    mutationFn: () => Services.applications.reissueApplicationToken(applicationId),
    gcTime: 0,
    onSuccess: (issued) => {
      setLink(issued.tracking_url);
    },
    onError: (failure) => {
      setError(
        resolveErrorMessage(foldUnknownFieldErrors(failure), tErrors, t("failed"), NON_FIELD),
      );
    },
  });

  if (link !== null) {
    return (
      <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
        <ResponsiveDialogContent className="max-w-md" closeLabel={tCommon("close")}>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{t("linkTitle")}</ResponsiveDialogTitle>
          </ResponsiveDialogHeader>
          <ResponsiveDialogBody className="space-y-4">
            <p className="text-sm text-muted-foreground">{t("shownOnce")}</p>
            <p className="text-sm text-muted-foreground">{t("oldStopped")}</p>
            <Input readOnly value={link} aria-label={t("linkLabel")} />
            <div className="flex justify-center rounded-md border border-border p-3">
              <QRCodeSVG
                value={link}
                size={QR_SIZE}
                level="M"
                marginSize={4}
                title={t("qrTitle")}
              />
            </div>
          </ResponsiveDialogBody>
          <ResponsiveDialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(link).then(
                  () => {
                    toast.success(t("copied"));
                  },
                  () => {
                    toast.error(t("copyFailed"));
                  },
                );
              }}
            >
              {t("copy")}
            </Button>
            <Button
              onClick={() => {
                setLink(null);
                onOpenChange(false);
              }}
            >
              {t("done")}
            </Button>
          </ResponsiveDialogFooter>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    );
  }

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description")}
      confirmLabel={t("confirm")}
      isPending={mutation.isPending}
      error={error}
      onConfirm={() => {
        setError(undefined);
        mutation.mutate();
      }}
    />
  );
}
