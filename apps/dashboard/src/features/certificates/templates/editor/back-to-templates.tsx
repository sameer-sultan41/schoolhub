"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { ArrowLeft } from "lucide-react";

import { Paths } from "@/config/paths";

export function BackToTemplates() {
  const t = useTranslations("certificates.templates");
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link href={Paths.CERTIFICATES_TEMPLATES}>
        <ArrowLeft aria-hidden="true" className="rtl:rotate-180" />
        {t("actions.back")}
      </Link>
    </Button>
  );
}
