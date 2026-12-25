"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { PickerPopover } from "@/features/communication/messages/picker-popover";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type BookTitleRecord } from "@/services";
import {
  MERGE_PICKER_PAGE_SIZE,
  MERGE_PICKER_RESOURCE,
} from "@/services/modules/library/titles/titles-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

const NO_KNOWN_FIELDS: readonly string[] = [];

export interface MergeTitleDialogProps {
  /** The title that goes away. The one picked here is kept. */
  source: BookTitleRecord;
  onOpenChange: (open: boolean) => void;
  onMerged: (kept: BookTitleRecord) => void;
}

/** What tells two editions of one title apart in the picker. */
function titleHint(title: BookTitleRecord): string {
  return [title.authors, title.edition, title.isbn].filter(Boolean).join(" · ");
}

/** Moves a duplicate title's copies to the title to keep, then deletes the duplicate. Names both
 * and what moves before the merge, which has no undo. Mounted only while open. */
export function MergeTitleDialog({ source, onOpenChange, onMerged }: MergeTitleDialogProps) {
  const t = useTranslations("library.merge");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [input, setInput] = useState("");
  const [kept, setKept] = useState<BookTitleRecord | null>(null);
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);

  const pageQuery = { page: 1, pageSize: MERGE_PICKER_PAGE_SIZE, search: search || undefined };
  const matches = useQuery({
    queryKey: queryKeys.list(LIBRARY_QUERY_MODULE, MERGE_PICKER_RESOURCE, pageQuery),
    queryFn: () => Services.bookTitles.fetchTitlePage(pageQuery),
    enabled: pickerOpen,
  });
  const found = matches.data?.items ?? [];
  const choices = found.filter((title) => title.id !== source.id);
  const unlisted = (matches.data?.pagination?.total_count ?? 0) - found.length;
  // With no search the source always matches, so when it isn't listed it is one of the unlisted.
  const isSourceUnlisted = search === "" && choices.length === found.length;
  const hasMore = unlisted > (isSourceUnlisted ? 1 : 0);

  const form = useForm({ defaultValues: { kept_id: "" } });
  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: ({ kept_id }: { kept_id: string }) =>
      Services.bookTitles.mergeTitle(kept_id, source.id),
    knownFields: NO_KNOWN_FIELDS,
    onSuccess: (result) => {
      invalidate();
      toast.success(t("merged", { kept: result.title }));
      onMerged(result);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <FormDialogLayout
      open
      nested
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("merging")}
      submitLabel={t("confirm")}
      submitDisabled={kept === null}
    >
      <p className="text-sm break-words text-foreground">
        {t.rich("source", { title: source.title, name: (chunks) => <NameText>{chunks}</NameText> })}
      </p>
      <PickerPopover
        triggerLabel={t(kept ? "changeKept" : "chooseKept")}
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        searchLabel={t("searchKept")}
        search={input}
        onSearchChange={setInput}
        options={choices.map((title) => ({
          id: title.id,
          label: title.title,
          hint: titleHint(title),
        }))}
        isLoading={matches.isPending}
        error={
          matches.isError ? resolveErrorMessage(matches.error, tErrors, t("searchFailed")) : null
        }
        note={hasMore ? t("moreMatches", { shown: choices.length }) : undefined}
        onPick={(id) => {
          form.setValue("kept_id", id);
          setKept(choices.find((title) => title.id === id) ?? null);
        }}
        closeOnPick
      >
        {kept && (
          <p className="text-sm break-words text-foreground">
            {t.rich("kept", { title: kept.title, name: (chunks) => <NameText>{chunks}</NameText> })}
            <span dir="auto" className="block text-xs text-muted-foreground">
              {titleHint(kept)}
            </span>
          </p>
        )}
      </PickerPopover>
      {kept && (
        <Alert variant="warning">
          <AlertDescription>
            {t("consequence", {
              source: source.title,
              kept: kept.title,
              count: source.total_copies,
            })}
          </AlertDescription>
        </Alert>
      )}
    </FormDialogLayout>
  );
}

function NameText({ children }: { children: ReactNode }) {
  return <bdi className="font-medium">{children}</bdi>;
}
