"use client";

import { useTranslations } from "next-intl";

import { smsSegments } from "@/services/modules/notification-templates/notification-templates-helper";

/** An SMS body's length and part count: a warning past one part, never a block (§11). */
export function SmsCounter({ text }: { text: string }) {
  const t = useTranslations("communication.templates.editor");
  const { encoding, length, segments } = smsSegments(text);
  return (
    <p
      className={
        segments > 1 ? "text-xs font-medium text-foreground" : "text-xs text-muted-foreground"
      }
      aria-live="polite"
    >
      {t(encoding === "gsm7" ? "smsCountGsm" : "smsCountUnicode", { length, segments })}
      {segments > 1 && ` ${t("smsMultipart")}`}
    </p>
  );
}
