"use client";

import type { ReactNode, SyntheticEvent } from "react";
import { useTranslations } from "next-intl";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { Alert, Button, Form } from "@schoolhub/ui";

import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { useIsDesktopShell } from "@/hooks/use-is-desktop-shell";

export interface FormDialogLayoutProps<TValues extends FieldValues> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** An intro line above the fields. */
  description?: string;
  form: UseFormReturn<TValues>;
  onSubmit: (event: SyntheticEvent) => void;
  /** The server's refusal, shown above the fields. */
  formError: string | null;
  isPending: boolean;
  /** The submit button's screen-reader text while `isPending`. */
  submittingLabel: string;
  /** The submit button's text; defaults to "Save" (`common.save`). */
  submitLabel?: string;
  /** Holds the submit back, e.g. until a value differs from the record it would change. */
  submitDisabled?: boolean;
  /** Refuses to close while `isPending`, for a write whose answer must not be lost. */
  holdOpenWhilePending?: boolean;
  /** True for a form opened from inside an open sheet (see `ResponsiveDialog`). */
  nested?: boolean;
  /** Moves the focus once the dialog is gone, for one opened with no Radix trigger. */
  onCloseFocus?: () => void;
  children: ReactNode;
}

/**
 * The dialog around a form: title, scrolling body (intro, then the server's error, above the
 * fields) and Cancel / submit, a bottom drawer on mobile. The caller owns the form, its submit
 * (`useFormDialogSubmit`) and the fields.
 */
export function FormDialogLayout<TValues extends FieldValues>({
  open,
  onOpenChange,
  title,
  description,
  form,
  onSubmit,
  formError,
  isPending,
  submittingLabel,
  submitLabel,
  submitDisabled,
  holdOpenWhilePending = false,
  nested,
  onCloseFocus,
  children,
}: FormDialogLayoutProps<TValues>) {
  const tCommon = useTranslations("common");
  const isMobile = !useIsDesktopShell();
  const isHeldOpen = holdOpenWhilePending && isPending;

  function handleOpenChange(next: boolean) {
    if (!next && isHeldOpen) return;
    onOpenChange(next);
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange} nested={nested}>
      <ResponsiveDialogContent
        className="max-w-lg"
        closeLabel={tCommon("close")}
        showCloseButton={!isHeldOpen}
        onCloseAutoFocus={
          onCloseFocus &&
          ((event) => {
            event.preventDefault();
            onCloseFocus();
          })
        }
      >
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>
            {/* A title can hold a name of one long word. */}
            <span className="wrap-anywhere">{title}</span>
          </ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <Form {...form}>
          <form
            noValidate
            onSubmit={onSubmit}
            className={isMobile ? "flex min-h-0 grow flex-col" : undefined}
          >
            <ResponsiveDialogBody
              className={
                isMobile
                  ? "space-y-4 overflow-y-auto break-words"
                  : "max-h-[65vh] space-y-4 overflow-y-auto pe-1 break-words"
              }
            >
              {description && <p className="text-sm text-muted-foreground">{description}</p>}
              {formError && <Alert variant="destructive">{formError}</Alert>}
              {children}
            </ResponsiveDialogBody>
            <ResponsiveDialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isHeldOpen}
                onClick={() => {
                  handleOpenChange(false);
                }}
              >
                {tCommon("cancel")}
              </Button>
              <Button
                type="submit"
                disabled={submitDisabled}
                isLoading={isPending}
                loadingLabel={submittingLabel}
              >
                {submitLabel ?? tCommon("save")}
              </Button>
            </ResponsiveDialogFooter>
          </form>
        </Form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
