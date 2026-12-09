"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

export interface TemplateVariablesProps {
  /** The platform template's declared variables. */
  variables: readonly string[];
  /** Inserts `{{ name }}` where the body's cursor is; omitted when the text is read-only. */
  onInsert?: (token: string) => void;
}

/** The placeholders a template may use, as chips; each inserts itself into the body. */
export function TemplateVariables({ variables, onInsert }: TemplateVariablesProps) {
  const t = useTranslations("communication.templates.editor");
  if (variables.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("noVariables")}</p>;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-xs text-muted-foreground">
        {onInsert ? t("variablesHint") : t("variables")}
      </p>
      <ul className="flex flex-wrap gap-1.5" aria-label={t("variables")}>
        {variables.map((name) => {
          const token = `{{ ${name} }}`;
          return (
            <li key={name}>
              {onInsert ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={t("insert", { token })}
                  onClick={() => {
                    onInsert(token);
                  }}
                >
                  <span dir="ltr">{token}</span>
                </Button>
              ) : (
                <code dir="ltr" className="rounded-md bg-muted px-1.5 py-0.5 text-xs">
                  {token}
                </code>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
