"use client";

import { useState } from "react";
import { Button, Card, CardContent } from "@schoolhub/ui";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { useUrlParams } from "@/hooks/use-url-params";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { VERIFICATION_CODE_PARAM } from "@/services/modules/certificate-verification/certificate-verification-constant";
import {
  certificateOutcome,
  failedCheckOutcome,
  readVerificationCode,
} from "@/services/modules/certificate-verification/certificate-verification-helper";
import { VerificationForm } from "./verification-form";
import { VerificationResult } from "./verification-result";

/** `/verify`: checks the code in the link at once, or one typed by hand. */
export function VerifyCertificate() {
  const t = useTranslations("verify");
  const { searchParams, setParams } = useUrlParams();
  const [typedCode, setTypedCode] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const code = typedCode ?? readVerificationCode(searchParams.get(VERIFICATION_CODE_PARAM) ?? "");

  const check = useQuery({
    // A new attempt is a new entry, so the last answer never stands while a check is running.
    queryKey: queryKeys.list("certificate-verification", "certificate", { code, attempt }),
    queryFn: () => Services.certificateVerification.verifyCertificate(code),
    enabled: code !== "",
    gcTime: 0,
    // Everyone behind one address shares 30 checks a minute, so only the reader repeats one.
    retry: false,
    // The default waits for a connection, and an offline reader would see "Checking" for ever.
    networkMode: "always",
  });

  function checkTyped(next: string) {
    setTypedCode(next);
    // The link's code is no longer the one shown; a typed one is never put in the address.
    setParams({ [VERIFICATION_CODE_PARAM]: null });
    setAttempt((count) => count + 1);
  }

  const outcome = check.data
    ? certificateOutcome(check.data)
    : check.error
      ? failedCheckOutcome(check.error)
      : null;
  const canRetry = outcome === "too_many" || outcome === "unavailable";

  return (
    <div>
      {/* Always in the page: a screen reader announces only what changes inside a region it knows. */}
      <div role="status" className="*:mb-6">
        {check.isFetching ? (
          <p className="text-sm text-muted-foreground">{t("checking")}</p>
        ) : outcome ? (
          <VerificationResult
            outcome={outcome}
            certificate={outcome === "unavailable" ? undefined : check.data}
          />
        ) : null}
      </div>
      {canRetry ? (
        <Button
          type="button"
          variant="outline"
          block
          className="mb-6"
          onClick={() => {
            setAttempt((count) => count + 1);
          }}
        >
          {t("retry")}
        </Button>
      ) : null}
      <Card>
        <CardContent className="p-5">
          <VerificationForm isChecking={check.isFetching} onSubmit={checkTyped} />
        </CardContent>
      </Card>
    </div>
  );
}
