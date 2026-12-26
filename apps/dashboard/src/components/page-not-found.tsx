import Link from "next/link";
import { Button } from "@schoolhub/ui";
import { useTranslations } from "next-intl";

import { Paths } from "@/config/paths";

/** The 404 page's text and its way out. `/` leads anyone home: the proxy sends a signed-in
 * visitor to their shell and everyone else to the sign-in page. */
export function PageNotFound() {
  const t = useTranslations("notFound");

  return (
    <div className="mx-auto max-w-xl px-6 py-24 text-center">
      <h1 className="font-heading text-2xl font-semibold text-foreground">{t("title")}</h1>
      <p className="mt-3 text-muted-foreground">{t("description")}</p>
      <Button asChild className="mt-6">
        <Link href={Paths.ROOT}>{t("home")}</Link>
      </Button>
    </div>
  );
}
