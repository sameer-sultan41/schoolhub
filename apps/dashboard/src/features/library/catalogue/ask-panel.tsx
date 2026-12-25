"use client";

import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  EmptyState,
  Input,
  Label,
} from "@schoolhub/ui";
import { SearchX, Sparkles } from "lucide-react";

import { AiGeneratedBadge } from "@/components/ai-generated-badge";
import { useSubmitGuard } from "@/hooks/use-submit-guard";
import { MODULE_DISABLED_CODE } from "@/lib/constants";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services, type BookTitleAskResult } from "@/services";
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
  const tErrors = useTranslations("errors");
  const inputId = useId();
  const hintId = useId();
  const [question, setQuestion] = useState("");
  const queryClient = useQueryClient();
  const { guard } = useSubmitGuard();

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
  const asked = question.trim();
  const isDisabled = ask.error instanceof ApiError && ask.error.code === MODULE_DISABLED_CODE;
  const answer = ask.data;
  const results = (answer?.results ?? []).filter((title) => !removedIds.has(title.id));
  const total = answer ? answer.totalCount - (answer.results.length - results.length) : 0;

  function submit() {
    if (asked === "") return;
    void guard(
      () =>
        new Promise<void>((resolve) => {
          ask.mutate(asked, {
            onSettled: () => {
              resolve();
            },
          });
        }),
    );
  }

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
        <form
          noValidate
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Label htmlFor={inputId}>{t("label")}</Label>
          <div className="flex flex-wrap gap-2.5">
            <Input
              id={inputId}
              dir="auto"
              className="min-w-48 flex-1"
              value={question}
              maxLength={TITLE_QUESTION_MAX}
              placeholder={t("placeholder")}
              aria-describedby={hintId}
              onChange={(event) => {
                setQuestion(event.target.value);
              }}
            />
            <Button type="submit" disabled={asked === "" || ask.isPending}>
              <Sparkles aria-hidden="true" />
              {t("submit")}
            </Button>
          </div>
          <p id={hintId} className="text-sm text-muted-foreground">
            {t("namesHint")}
          </p>
        </form>
        {ask.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              {resolveErrorMessage(
                foldUnknownFieldErrors(ask.error),
                tErrors,
                t("failed"),
                NON_FIELD,
              )}
              {isDisabled && <p>{t("searchStillWorks")}</p>}
            </AlertDescription>
          </Alert>
        )}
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
