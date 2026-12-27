"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Input, Label } from "@schoolhub/ui";
import { Sparkles } from "lucide-react";

import { useSubmitGuard } from "@/hooks/use-submit-guard";
import { MODULE_DISABLED_CODE } from "@/lib/constants";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { ApiError } from "@/services";

export interface AskFormProps {
  texts: {
    label: string;
    placeholder: string;
    /** What happens to the question, read out with the field. */
    hint: string;
    submit: string;
    /** For an error that carries no reason. */
    failed: string;
    /** What still works while the school has the feature off. */
    whenDisabled: string;
  };
  maxLength: number;
  isPending: boolean;
  error: Error | null;
  /** Asks the trimmed question. No other is sent until `onSettled` is called. */
  onAsk: (question: string, onSettled: () => void) => void;
}

/** A question to AI in everyday words, and why it failed. A failed question stays in the field. */
export function AskForm({ texts, maxLength, isPending, error, onAsk }: AskFormProps) {
  const tErrors = useTranslations("errors");
  const inputId = useId();
  const hintId = useId();
  const [question, setQuestion] = useState("");
  const { guard } = useSubmitGuard();
  const asked = question.trim();
  const isDisabled = error instanceof ApiError && error.code === MODULE_DISABLED_CODE;

  function submit() {
    if (asked === "") return;
    // One question at a time, so a late answer never replaces a newer one.
    void guard(
      () =>
        new Promise<void>((resolve) => {
          onAsk(asked, () => {
            resolve();
          });
        }),
    );
  }

  return (
    <>
      <form
        noValidate
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Label htmlFor={inputId}>{texts.label}</Label>
        <div className="flex flex-wrap gap-2.5">
          <Input
            id={inputId}
            dir="auto"
            className="min-w-48 flex-1"
            value={question}
            maxLength={maxLength}
            placeholder={texts.placeholder}
            aria-describedby={hintId}
            onChange={(event) => {
              setQuestion(event.target.value);
            }}
          />
          <Button type="submit" disabled={asked === "" || isPending}>
            <Sparkles aria-hidden="true" />
            {texts.submit}
          </Button>
        </div>
        <p id={hintId} className="text-sm text-muted-foreground">
          {texts.hint}
        </p>
      </form>
      {error !== null && (
        <Alert variant="destructive">
          <AlertDescription>
            {resolveErrorMessage(foldUnknownFieldErrors(error), tErrors, texts.failed, NON_FIELD)}
            {isDisabled && <p>{texts.whenDisabled}</p>}
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
