import { getTranslations } from "next-intl/server";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { ChangePasswordForm } from "@/features/account/change-password-form";
import { TwoStepCard } from "@/features/account/two-step-card";

export default async function AccountPage() {
  const t = await getTranslations("account");

  return (
    <Container>
      <div className="space-y-4">
        <h1 className="font-heading text-xl font-semibold text-foreground">{t("title")}</h1>
        <ChangePasswordForm />
        <TwoStepCard />
      </div>
    </Container>
  );
}
