"use client";

import { useRef, useState } from "react";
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
  const resultRef = useRef<HTMLDivElement>(null);
  /** Replaces the link's code once the reader uses the field; "" while they are typing. */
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

  /** Leaves the link's code for a typed one, which is never put in the address. */
  function replaceCode(next: string) {
    setTypedCode(next);
    setParams({ [VERIFICATION_CODE_PARAM]: null });
  }

  function checkTyped(next: string) {
    replaceCode(next);
    setAttempt((count) => count + 1);
  }

  /** One certificate's answer must not stand beside another one's code. */
  function clearResult() {
    replaceCode("");
  }

  function checkAgain() {
    // The button goes away while the check runs, and would take the keyboard's place with it.
    resultRef.current?.focus();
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
      <div ref={resultRef} role="status" tabIndex={-1} className="*:mb-6">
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
        <Button type="button" variant="outline" block className="mb-6" onClick={checkAgain}>
          {t("retry")}
        </Button>
      ) : null}
      <Card>
        <CardContent className="p-5">
          <VerificationForm
            isChecking={check.isFetching}
            onSubmit={checkTyped}
            onClear={clearResult}
          />
        </CardContent>
      </Card>
    </div>
  );
}
