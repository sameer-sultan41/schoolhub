"use client";

import { Button } from "@schoolhub/ui";
import { useTranslations } from "next-intl";

import { useSelectLocale } from "@/hooks/use-select-locale";
import { SUPPORTED_LOCALES } from "@/lib/locale";

/** Each language under its own name, for a reader who has no account menu to change it in. */
export function LocaleSwitch() {
  const t = useTranslations("nav.locale");
  const { locale, selectLocale } = useSelectLocale();
  return (
    <div role="group" aria-label={t("label")} className="flex gap-1">
      {SUPPORTED_LOCALES.map((code) => (
        <Button
          key={code}
          type="button"
          size="sm"
          variant={code === locale ? "outline" : "ghost"}
          lang={code}
          aria-pressed={code === locale}
          onClick={() => {
            selectLocale(code);
          }}
        >
          {t(code)}
        </Button>
      ))}
    </div>
  );
}
