"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Card, CardContent, EmptyState } from "@schoolhub/ui";
import { SearchX } from "lucide-react";

import { AiGeneratedBadge } from "@/components/ai-generated-badge";
import { AskForm } from "@/components/ask-form";
import { queryKeys } from "@/lib/query-client";
import { Services, type BookTitleAskResult } from "@/services";
import {
  TITLE_QUESTION_MAX,
  TITLES_RESOURCE,
} from "@/services/modules/library/titles/titles-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { AskFilters } from "./ask-filters";
import { AskResultItem } from "./ask-result-item";

export interface AskPanelProps {
  categoryPaths: ReadonlyMap<string, string>;
  /** Titles deleted, or merged into another, since the answer came. */
  removedIds: ReadonlySet<string>;
  onOpen: (titleId: string) => void;
}

/** The AI catalogue search: a question in everyday words, the filters it was read as, and the
 * first matching titles. The question stays out of the URL, since it may hold a name. */
export function AskPanel({ categoryPaths, removedIds, onOpen }: AskPanelProps) {
  const t = useTranslations("library.ask");
  const queryClient = useQueryClient();

  const ask = useMutation({
    mutationFn: Services.bookTitles.askTitles,
    onSuccess: (answer) => {
      // Each row reads its title from here, so a change saved elsewhere on the page shows too.
      for (const title of answer.results) {
        queryClient.setQueryData(
          queryKeys.detail(LIBRARY_QUERY_MODULE, TITLES_RESOURCE, title.id),
          title,
        );
      }
    },
  });
  const answer = ask.data;
  const results = (answer?.results ?? []).filter((title) => !removedIds.has(title.id));
  const total = answer ? answer.totalCount - (answer.results.length - results.length) : 0;

  function status() {
    if (ask.isPending) return t("searching");
    if (!answer) return "";
    return results.length < total
      ? t("firstResults", { shown: results.length, total })
      : t("resultCount", { count: total });
  }

  return (
    <Card>
      <CardContent className="space-y-4">
        <AskForm
          texts={{
            label: t("label"),
            placeholder: t("placeholder"),
            hint: t("namesHint"),
            submit: t("submit"),
            failed: t("failed"),
            whenDisabled: t("searchStillWorks"),
          }}
          maxLength={TITLE_QUESTION_MAX}
          isPending={ask.isPending}
          error={ask.error}
          onAsk={(question, onSettled) => {
            ask.mutate(question, { onSettled });
          }}
        />
        {answer && <AskNotices answer={answer} />}
        {answer && (
          <div className="flex flex-wrap items-center gap-2.5">
            {!answer.usedFallback && <AiGeneratedBadge />}
            <AskFilters filters={answer.filters} categoryPaths={categoryPaths} />
          </div>
        )}
        <p role="status" className="text-sm text-muted-foreground">
          {status()}
        </p>
        {answer && results.length === 0 && (
          <EmptyState icon={SearchX} title={t("emptyTitle")} description={t("emptyDescription")} />
        )}
        {results.length > 0 && (
          <ul aria-label={t("resultsLabel")} className="flex flex-col gap-3">
            {results.map((title) => (
              <AskResultItem
                key={title.id}
                title={title}
                categoryPaths={categoryPaths}
                onOpen={onOpen}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** What the viewer should know about how the answer was made. */
function AskNotices({ answer }: { answer: BookTitleAskResult }) {
  const t = useTranslations("library.ask");
  return (
    <>
      {answer.usedFallback && (
        <Alert variant="info">
          <AlertDescription>{t("fallback")}</AlertDescription>
        </Alert>
      )}
      {answer.budgetWarning && (
        <Alert variant="warning">
          <AlertDescription>{t("budgetWarning")}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
