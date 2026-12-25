"use client";

import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@schoolhub/ui";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { useIsDesktopShell } from "@/hooks/use-is-desktop-shell";

/**
 * A plain confirm — Radix `AlertDialog` on desktop, a vaul `Drawer` on mobile — shared by
 * any caller that needs only a title/description/confirm button, no form fields.
 *
 * Extracted now rather than copy-pasted a third time: `exit-staff-dialog.tsx` and
 * `student-documents-tab.tsx`'s delete confirmation both have their own one-off version
 * of this split, both keyed on `useIsMobile()` (768px) instead of this app's real
 * breakpoint convention, `useIsDesktopShell()` (1024px) — `withdraw-student-dialog.tsx`
 * already uses the correct one. Migrating those two existing copies onto this component
 * would also fix their 768–1023px bug, but that's a separate, pre-existing issue outside
 * this phase's own goal — deferred to its own follow-up `fix` PR (see `deferred-work.md`).
 *
 * Desktop uses `AlertDialogAction`'s own `preventDefault` + manual `onConfirm` call to
 * avoid Radix auto-closing the dialog before an async mutation resolves — same pattern as
 * `withdraw-student-dialog.tsx`.
 */
export interface ResponsiveAlertDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  /** Disables both buttons and refuses to close, so the answer always has a dialog to land in. */
  isPending: boolean;
  /** Holds the confirm back while the cancel stays open, e.g. until what it confirms is read. */
  isConfirmDisabled?: boolean;
  /** Moves the focus once the dialog is gone, for one opened with no Radix trigger. */
  onCloseFocus?: () => void;
  /** A server error to show inline, without closing the dialog — e.g. a 422
   * segregation-of-duties rejection on a transfer decision. */
  error?: string;
  /** `AlertDialogAction`'s own variant — e.g. `"destructive"` for a reject decision.
   * Omitted entirely for the default styling, never `"default"` (not a real value either
   * primitive accepts). */
  variant?: "destructive";
  /** What the confirm acts on, shown under the description (e.g. the question an approval
   * publishes), when one sentence can't carry it. */
  children?: ReactNode;
}

export function ResponsiveAlertDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  isPending,
  isConfirmDisabled = false,
  onCloseFocus,
  error,
  variant,
  children,
}: ResponsiveAlertDialogProps) {
  const isDesktop = useIsDesktopShell();
  const tCommon = useTranslations("common");

  function handleOpenChange(next: boolean) {
    if (!next && isPending) return;
    onOpenChange(next);
  }

  const onCloseAutoFocus = onCloseFocus
    ? (event: Event) => {
        event.preventDefault();
        onCloseFocus();
      }
    : undefined;

  const errorAlert = error ? (
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  ) : null;

  if (isDesktop) {
    return (
      <AlertDialog open={open} onOpenChange={handleOpenChange}>
        <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          {children}
          {errorAlert}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>{tCommon("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant={variant}
              disabled={isPending || isConfirmDisabled}
              onClick={(event) => {
                event.preventDefault();
                onConfirm();
              }}
            >
              {confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }

  return (
    <Drawer open={open} onOpenChange={handleOpenChange} dismissible={false}>
      <DrawerContent
        role="alertdialog"
        closeLabel={tCommon("close")}
        close={!isPending}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DrawerHeader>
          <DrawerTitle>{title}</DrawerTitle>
          <DrawerDescription>{description}</DrawerDescription>
        </DrawerHeader>
        {children && <div className="px-4">{children}</div>}
        {errorAlert}
        <DrawerFooter>
          <Button
            variant="outline"
            disabled={isPending}
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {tCommon("cancel")}
          </Button>
          <Button variant={variant} disabled={isPending || isConfirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
