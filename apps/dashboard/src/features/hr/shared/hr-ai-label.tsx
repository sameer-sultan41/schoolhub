"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";
import { Sparkles } from "lucide-react";

/** Which AI label: a statistical flag HR weighs (`advisory`), or model-written text
 * (`readOnly`). */
export type HrAiLabelKind = "advisory" | "readOnly";

/** The label ai-governance.md §8 requires on every AI output HR reads: an icon and the words,
 * so the colour never carries it alone. */
export function HrAiLabel({ kind }: { kind: HrAiLabelKind }) {
  const t = useTranslations("hr");
  return (
    <Badge variant="info" appearance="light">
      <Sparkles aria-hidden="true" />
      {t(`ai.${kind}`)}
    </Badge>
  );
}
