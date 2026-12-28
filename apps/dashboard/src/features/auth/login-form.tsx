"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  Alert,
  AlertDescription,
  Button,
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
} from "@schoolhub/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { isMfaChallenge } from "@schoolhub/types";
import { mfaVerifyPath, Paths } from "@/config/paths";
import { homePathFor } from "@/lib/home-path";
import { safeNextPath } from "@/lib/safe-next-path";
import { parseTenantSlug } from "@/lib/host";
import { useRuntimeConfig } from "@/providers/runtime-config-provider";
import { ApiError, Services } from "@/services";
import { loginSchema, type LoginValues } from "@/services/modules/auth/auth.schema";
import { AuthPageHeader } from "./auth-page-header";
import { PasswordField } from "./password-field";

export function LoginForm() {
  const t = useTranslations("auth.login");
  const { platformDomain } = useRuntimeConfig();
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();

  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: "", password: "" },
  });
  const { handleSubmit, setError } = form;

  const mutation = useMutation({
    mutationFn: Services.auth.login,
    onSuccess: (data) => {
      // A new identity starts from an empty cache: nothing a previous user read (their
      // `/auth/me`, a staff list, another family's portal) may be shown or routed on.
      queryClient.clear();
      const next = searchParams.get("next");
      if (isMfaChallenge(data)) {
        // No session yet: the second factor finishes the sign-in, then honours `next`.
        router.replace(mfaVerifyPath(next));
        return;
      }
      // The auth layout's own logo links to /dashboard (unconditionally, next= or not),
      // so Next's Router Cache may already hold that route resolving to the pre-login
      // redirect back to /login — prefetched the instant this page mounted, while still
      // signed out. refresh() drops the Router Cache first, so the replace() below is
      // forced to re-check the proxy for real instead of serving that stale cached
      // redirect straight from the client with no new request at all.
      router.refresh();
      // A student or guardian lands on the portal; the staff shell would only bounce them there.
      router.replace(safeNextPath(next) ?? homePathFor(data.user));
    },
    onError: (error: unknown) => {
      if (!(error instanceof ApiError)) return;
      // Map the envelope's field details onto the form; never invent a message for a known code.
      for (const [field, issue] of Object.entries(error.fieldErrors())) {
        if (field === "identifier" || field === "password") {
          setError(field, { type: "server", message: issue });
        }
      }
    },
  });

  const isRefused = mutation.error instanceof ApiError && mutation.error.isUnauthenticated;
  const formError =
    mutation.error instanceof ApiError
      ? isRefused
        ? t("genericError")
        : tErrors.has(mutation.error.code)
          ? tErrors(mutation.error.code)
          : mutation.error.message
      : null;

  return (
    <div className="space-y-5">
      <AuthPageHeader title={t("title")} subtitle={t("subtitle")} />

      {formError ? (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{formError}</p>
            {/* On every 401: the API never says that an account is locked (ADR-0084). */}
            {isRefused ? <p>{t("pauseHint")}</p> : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <Form {...form}>
        <form
          className="space-y-4"
          // react-hook-form's handleSubmit always returns an async wrapper, so onSubmit
          // is a promise-returning function where the DOM expects void — but `void` alone
          // only silences that mismatch, it does not handle a rejection. A validation
          // failure itself never rejects (react-hook-form resolves that internally via
          // setError), and mutation.mutate is fire-and-forget, but an unexpected throw
          // inside the resolver would otherwise vanish as an unhandled rejection with
          // nothing here to say so — hence the explicit .catch().
          onSubmit={(event) => {
            handleSubmit((values) => {
              // Tenant comes from the subdomain (<slug>.<platform-domain>:3000), not a
              // form field — `window` is safe here since this handler only ever runs
              // client-side, in response to a real submit event.
              const school = parseTenantSlug(window.location.hostname, platformDomain);
              mutation.mutate(school ? { ...values, school } : values);
            })(event).catch((error: unknown) => {
              console.error("Unexpected error while submitting the sign-in form:", error);
            });
          }}
          noValidate
        >
          <FormField
            control={form.control}
            name="identifier"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("identifier")}</FormLabel>
                <FormDescription>{t("identifierHint")}</FormDescription>
                <FormControl required>
                  <Input {...field} autoComplete="username" autoFocus />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <PasswordField
            control={form.control}
            name="password"
            label={t("password")}
            autoComplete="current-password"
            labelAside={
              <Link
                href={Paths.FORGOT_PASSWORD}
                className="text-xs text-primary underline-offset-4 hover:underline"
              >
                {t("forgotPassword")}
              </Link>
            }
          />

          <Button type="submit" block isLoading={mutation.isPending} loadingLabel={t("submitting")}>
            {t("submit")}
          </Button>
        </form>
      </Form>
    </div>
  );
}
