"use client";

import { useTranslations } from "next-intl";

import { AiLabel } from "@/components/ai-label";

/** Which AI label: a statistical flag HR weighs (`advisory`), or model-written text
 * (`readOnly`). */
export type HrAiLabelKind = "advisory" | "readOnly";

/** The AI label on every AI output HR reads, in HR's own words. */
export function HrAiLabel({ kind }: { kind: HrAiLabelKind }) {
  const t = useTranslations("hr");
  return <AiLabel>{t(`ai.${kind}`)}</AiLabel>;
}
