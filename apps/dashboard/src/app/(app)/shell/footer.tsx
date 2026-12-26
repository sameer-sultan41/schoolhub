"use client";

import { useTranslations } from "next-intl";

import { Container } from "@/app/(app)/shell/partials/common/container";

export function Footer() {
  const t = useTranslations("app");

  return (
    <footer className="footer">
      <Container>
        <p className="py-5 text-center text-sm text-muted-foreground md:text-start">
          {/* As text: ICU would group a number, "2,026". */}
          {t("copyright", { year: String(new Date().getFullYear()) })}
        </p>
      </Container>
    </footer>
  );
}
