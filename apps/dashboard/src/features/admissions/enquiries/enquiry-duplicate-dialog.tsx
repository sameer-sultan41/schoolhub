"use client";

import Link from "next/link";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, AlertTitle, Button } from "@schoolhub/ui";
import { toast } from "sonner";

import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { Paths } from "@/config/paths";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { Services } from "@/services";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface EnquiryDuplicateDialogProps {
  onOpenChange: (open: boolean) => void;
  /** The enquiry just captured. */
  newId: string;
  /** `meta.duplicate_of`: the oldest open enquiry with the same phone or email that the caller
   * may read. Nothing else about it is assumed. */
  duplicateOf: string;
  /** False hides Merge (it takes `admissions.enquiry.update`). */
  canMerge: boolean;
}

/**
 * Shown after a capture the API flagged: the enquiry is saved, and an open one already has its
 * phone or email. Offers a link to that enquiry by its id only, and Merge, which folds the new
 * enquiry into the older one (`:merge`, the older kept; the API never merges on its own).
 */
export function EnquiryDuplicateDialog({
  onOpenChange,
  newId,
  duplicateOf,
  canMerge,
}: EnquiryDuplicateDialogProps) {
  const t = useTranslations("admissions.enquiries");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);

  const merge = useMutation({
    mutationFn: () => Services.enquiries.mergeEnquiry(duplicateOf, { drop_id: newId }),
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("duplicate.merged"));
      onOpenChange(false);
    },
  });

  return (
    <ResponsiveDialog open onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="max-w-lg" closeLabel={tCommon("close")}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{t("capture.title")}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody className="space-y-4">
          <Alert variant="warning">
            <AlertTitle>{t("duplicate.title")}</AlertTitle>
            <AlertDescription>{t("duplicate.description")}</AlertDescription>
          </Alert>
          <Link
            href={Paths.ADMISSIONS_ENQUIRY(duplicateOf)}
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t("duplicate.open")}
          </Link>
          {merge.isError && (
            <Alert variant="destructive">
              <AlertDescription>
                {resolveErrorMessage(merge.error, tErrors, tCommon("submitFailed"), "drop_id")}
              </AlertDescription>
            </Alert>
          )}
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t("duplicate.done")}
          </Button>
          {canMerge && (
            <Button
              onClick={() => {
                merge.mutate();
              }}
              isLoading={merge.isPending}
              loadingLabel={t("duplicate.merge")}
            >
              {t("duplicate.merge")}
            </Button>
          )}
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
