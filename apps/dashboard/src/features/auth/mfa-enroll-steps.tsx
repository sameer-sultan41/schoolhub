"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useTranslations } from "next-intl";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  Label,
} from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { resolveErrorMessage } from "@/lib/error-message";
import { ApiError, Services, type MfaConfirmResponse, type MfaEnrollResponse } from "@/services";
import {
  createCurrentPasswordSchema,
  createMfaCodeSchema,
  type CurrentPasswordValues,
  type MfaCodeValues,
} from "@/services/modules/auth/auth.schema";
import { AuthPageHeader } from "./auth-page-header";
import { PasswordField } from "./password-field";

/** A QR code's side, in CSS pixels: large enough for a phone camera at arm's length. */
const QR_SIZE = 192;

export interface MfaEnrollStepsProps {
  /** Which heading each step opens with: "h1" where the steps are the whole page. */
  headingAs: "h1" | "h2";
  /** The second factor is on and the recovery codes are on screen. Whatever this does must keep
   * the steps mounted: the codes are shown this once. */
  onEnabled?: () => void;
  /** The user has ticked that the codes are saved. */
  onFinished: (session: MfaConfirmResponse) => void;
  /** Offers a way out until the second factor is on. */
  onCancel?: () => void;
}

/**
 * Turning TOTP on, for a platform operator's first sign-in and a staff member's account page: give
 * the password again (which makes a new secret, not yet enabled), scan the QR code from
 * `otpauth_uri` (or type the secret), confirm with a first code, then keep the ten recovery codes,
 * which are shown this once. The confirm answers a fresh session carrying the second factor.
 *
 * A wrong code is a 400 and the step stays; no refusal here signs the user out.
 */
export function MfaEnrollSteps({
  headingAs,
  onEnabled,
  onFinished,
  onCancel,
}: MfaEnrollStepsProps) {
  const t = useTranslations("auth.mfa.enroll");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const [enrolment, setEnrolment] = useState<MfaEnrollResponse | null>(null);
  const [session, setSession] = useState<MfaConfirmResponse | null>(null);
  const [saved, setSaved] = useState(false);

  const confirm = useMutation({
    mutationFn: (values: MfaCodeValues) => Services.auth.confirmMfa(values.code),
    onSuccess: (confirmed) => {
      setSession(confirmed);
      onEnabled?.();
    },
    // It holds the recovery codes.
    gcTime: 0,
  });

  if (session) {
    return (
      <div className="space-y-5">
        <AuthPageHeader
          as={headingAs}
          title={t("codesTitle")}
          subtitle={t("codesSubtitle")}
          focusOnMount
        />
        <ul className="grid grid-cols-2 gap-2 rounded-md border border-border p-3 font-mono text-sm">
          {session.recovery_codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <Button
          type="button"
          variant="outline"
          block
          onClick={() => {
            void navigator.clipboard.writeText(session.recovery_codes.join("\n")).then(
              () => toast.success(t("copied")),
              () => toast.error(t("copyFailed")),
            );
          }}
        >
          {t("copy")}
        </Button>
        <div className="flex items-start gap-2">
          <Checkbox
            id="mfa-codes-saved"
            checked={saved}
            onCheckedChange={(checked) => {
              setSaved(checked === true);
            }}
          />
          <Label htmlFor="mfa-codes-saved" className="font-normal">
            {t("savedConfirm")}
          </Label>
        </div>
        <Button
          type="button"
          block
          disabled={!saved}
          onClick={() => {
            onFinished(session);
          }}
        >
          {t("continue")}
        </Button>
      </div>
    );
  }

  if (!enrolment) {
    return <StartEnrolment headingAs={headingAs} onStarted={setEnrolment} onCancel={onCancel} />;
  }

  return (
    <ScanAndConfirm
      headingAs={headingAs}
      onCancel={onCancel}
      enrolment={enrolment}
      // `:confirm` goes through the auth proxy, which never refreshes: a 401 means the
      // password-only session ran out while the QR code was up.
      sessionEnded={confirm.error instanceof ApiError && confirm.error.isUnauthenticated}
      isPending={confirm.isPending}
      error={
        confirm.isError
          ? resolveErrorMessage(confirm.error, tErrors, tCommon("submitFailed"))
          : null
      }
      onSubmit={(values) => {
        confirm.mutate(values);
      }}
    />
  );
}

/** Asks for the password again: the session alone is not enough to set up a second factor. */
function StartEnrolment({
  headingAs,
  onStarted,
  onCancel,
}: Pick<MfaEnrollStepsProps, "headingAs" | "onCancel"> & {
  onStarted: (enrolment: MfaEnrollResponse) => void;
}) {
  const t = useTranslations("auth.mfa.enroll");
  const tCommon = useTranslations("common");
  const [sessionEnded, setSessionEnded] = useState(false);
  const [schema] = useState(() =>
    createCurrentPasswordSchema({ required: tCommon("requiredField") }),
  );
  const form = useForm<CurrentPasswordValues>({
    resolver: zodResolver(schema),
    defaultValues: { current_password: "" },
  });
  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values) => Services.auth.enrollMfa(values),
    knownFields: ["current_password"],
    onSuccess: onStarted,
    onError: (error) => {
      setSessionEnded(error instanceof ApiError && error.isUnauthenticated);
    },
    fallbackMessage: tCommon("submitFailed"),
    // It holds the password and the new secret.
    gcTime: 0,
  });

  return (
    <div className="space-y-5">
      <AuthPageHeader as={headingAs} title={t("title")} subtitle={t("subtitle")} />
      {formError && (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}
      {sessionEnded ? (
        <SignInAgainLink />
      ) : (
        <Form {...form}>
          <form noValidate className="space-y-4" onSubmit={handleSubmit}>
            <PasswordField
              control={form.control}
              name="current_password"
              label={t("password")}
              description={t("passwordHint")}
              autoComplete="current-password"
              autoFocus
            />
            <Button type="submit" block isLoading={isPending} loadingLabel={t("starting")}>
              {t("start")}
            </Button>
            <CancelButton onCancel={onCancel} />
          </form>
        </Form>
      )}
    </div>
  );
}

function CancelButton({ onCancel }: Pick<MfaEnrollStepsProps, "onCancel">) {
  const tCommon = useTranslations("common");
  if (!onCancel) return null;
  return (
    <Button type="button" variant="ghost" block onClick={onCancel}>
      {tCommon("cancel")}
    </Button>
  );
}

function SignInAgainLink() {
  const t = useTranslations("auth.mfa.enroll");
  const ref = useRef<HTMLAnchorElement>(null);
  // It appears in place of, or after, the button just pressed.
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <Link
      ref={ref}
      href={Paths.LOGIN}
      className="text-sm text-primary underline-offset-4 hover:underline"
    >
      {t("signInAgain")}
    </Link>
  );
}

function ScanAndConfirm({
  headingAs,
  onCancel,
  enrolment,
  sessionEnded,
  isPending,
  error,
  onSubmit,
}: Pick<MfaEnrollStepsProps, "headingAs" | "onCancel"> & {
  enrolment: MfaEnrollResponse;
  sessionEnded: boolean;
  isPending: boolean;
  error: string | null;
  onSubmit: (values: MfaCodeValues) => void;
}) {
  const t = useTranslations("auth.mfa.enroll");
  const tVerify = useTranslations("auth.mfa.verify");
  const tCommon = useTranslations("common");
  const [schema] = useState(() =>
    createMfaCodeSchema("code", {
      codeInvalid: tVerify("codeInvalid"),
      required: tCommon("requiredField"),
    }),
  );
  const form = useForm<MfaCodeValues>({
    resolver: zodResolver(schema),
    defaultValues: { code: "" },
  });

  return (
    <div className="space-y-5">
      <AuthPageHeader
        as={headingAs}
        title={t("scanTitle")}
        subtitle={t("scanSubtitle")}
        focusOnMount
      />
      {/* Dark on light, whatever the theme: a phone camera reads a QR code only that way round. */}
      <div className="flex justify-center rounded-md border border-border p-3">
        <QRCodeSVG
          value={enrolment.otpauth_uri}
          size={QR_SIZE}
          level="M"
          marginSize={4}
          title={t("qrTitle")}
        />
      </div>
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground">{t("manualEntry")}</p>
        <p className="font-mono text-sm break-all" dir="ltr">
          {enrolment.secret}
        </p>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {sessionEnded && <SignInAgainLink />}
      <Form {...form}>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            form
              .handleSubmit(onSubmit)(event)
              .catch((caught: unknown) => {
                console.error("Unexpected error while confirming the second factor:", caught);
              });
          }}
        >
          <FormField
            control={form.control}
            name="code"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{tVerify("code")}</FormLabel>
                <FormControl required>
                  <Input {...field} autoComplete="one-time-code" inputMode="numeric" />
                </FormControl>
                <FormDescription>{t("codeHint")}</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button type="submit" block isLoading={isPending} loadingLabel={t("confirming")}>
            {t("confirm")}
          </Button>
          {!isPending && <CancelButton onCancel={onCancel} />}
        </form>
      </Form>
    </div>
  );
}
