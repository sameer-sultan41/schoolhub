import { ApiError } from "@schoolhub/api-client";
import type { LoginResponse } from "@schoolhub/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement } from "react";
import messages from "../../../../messages/en.json";
import { parseTenantSlug } from "@/lib/host";
import { queryKeys } from "@/lib/query-client";
import { RuntimeConfigProvider } from "@/providers/runtime-config-provider";
import { Services } from "@/services";
import { buildUser, TEST_RUNTIME_CONFIG } from "@/test-utils";
import { LoginForm } from "../login-form";

function renderLoginForm(ui: ReactElement = <LoginForm />, runtimeConfig = TEST_RUNTIME_CONFIG) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    queryClient,
    ...render(
      <RuntimeConfigProvider config={runtimeConfig}>
        <NextIntlClientProvider locale="en" messages={messages}>
          <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
        </NextIntlClientProvider>
      </RuntimeConfigProvider>,
    ),
  };
}

function makeLoginResponse(): LoginResponse {
  return {
    access_token: "at-1",
    expires_in: 900,
    user: {
      id: "u1",
      email: "admin@cityschool.test",
      phone: null,
      full_name: "Ayesha Khan",
      avatar_url: null,
      locale: "en",
      tenant_id: "t1",
      tenant_summary: { name: "City School", slug: "city-school" },
      roles: [],
      permissions: [],
    },
  };
}

const mockReplace = jest.fn();
const mockRefresh = jest.fn();
const mockGet = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, refresh: mockRefresh }),
  useSearchParams: () => ({ get: mockGet }),
}));

// The real parser by default; one case swaps in a stub to read the domain it was given.
jest.mock("@/lib/host", () => {
  const actual = jest.requireActual<{ parseTenantSlug: typeof parseTenantSlug }>("@/lib/host");
  return { parseTenantSlug: jest.fn(actual.parseTenantSlug) };
});

jest.mock("@/services", () => ({
  // The real class: components `instanceof`-check it, and tests build `new ApiError(...)`.
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: { auth: { login: jest.fn() } },
}));

const mockLogin = Services.auth.login as jest.MockedFunction<typeof Services.auth.login>;
const mockParseTenantSlug = parseTenantSlug as jest.MockedFunction<typeof parseTenantSlug>;

async function fillAndSubmit(identifier: string, password: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/email or username/i), identifier);
  await user.type(screen.getByLabelText(/^password/i), password);
  await user.click(screen.getByRole("button", { name: /sign in/i }));
}

describe("LoginForm", () => {
  beforeEach(() => {
    mockLogin.mockReset();
    mockReplace.mockReset();
    mockRefresh.mockReset();
    mockGet.mockReset().mockReturnValue(null);
  });

  it("renders the sign-in fields", () => {
    renderLoginForm();

    expect(screen.getByLabelText(/email or username/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
  });

  it("toggles the password field's visibility", async () => {
    renderLoginForm();
    const user = userEvent.setup();
    const passwordInput = screen.getByLabelText(/^password/i);
    expect(passwordInput).toHaveAttribute("type", "password");

    await user.click(screen.getByRole("button", { name: /show password/i }));
    expect(passwordInput).toHaveAttribute("type", "text");

    await user.click(screen.getByRole("button", { name: /hide password/i }));
    expect(passwordInput).toHaveAttribute("type", "password");
  });

  it("redirects to /dashboard on a successful sign-in with no next param", async () => {
    mockLogin.mockResolvedValue(makeLoginResponse());

    renderLoginForm();
    await fillAndSubmit("admin@cityschool.test", "secret123");

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/dashboard");
    });
    // TanStack Query's useMutation calls mutationFn with a second (context) argument
    // beyond the variables — assert on the first call's first argument directly rather
    // than via toHaveBeenCalledWith, which requires every argument to match.
    expect(mockLogin.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ identifier: "admin@cityschool.test", password: "secret123" }),
    );
  });

  it("lands a restricted principal on the portal when there is no next param", async () => {
    const response = makeLoginResponse();
    mockLogin.mockResolvedValue({
      ...response,
      user: { ...response.user, is_restricted_principal: true },
    });

    renderLoginForm();
    await fillAndSubmit("guardian@cityschool.test", "secret123");

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/portal");
    });
  });

  it("a guardian logging in after a staff sign-out lands in the portal", async () => {
    const response = makeLoginResponse();
    mockLogin.mockResolvedValue({
      ...response,
      user: { ...response.user, is_restricted_principal: true },
    });

    const { queryClient } = renderLoginForm();
    // The previous staff user is still cached under the key the audience gate reads, along
    // with whatever that user's screens read.
    queryClient.setQueryData(queryKeys.currentUser(), buildUser([]));
    queryClient.setQueryData(queryKeys.list("students", "students", { page: 1 }), { items: [] });
    await fillAndSubmit("guardian@cityschool.test", "secret123");

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/portal");
    });
    // The whole cache is cleared, not only the current user.
    expect(queryClient.getQueryData(queryKeys.currentUser())).toBeUndefined();
    expect(
      queryClient.getQueryData(queryKeys.list("students", "students", { page: 1 })),
    ).toBeUndefined();
  });

  it("routes an mfa_required challenge to the second-factor page, not a home", async () => {
    // The server's real challenge body (core/rbac/views.py LoginView): no token, no user.
    mockLogin.mockResolvedValue({ mfa_required: true, mfa_token: "signed-challenge" });

    renderLoginForm();
    await fillAndSubmit("ops@schoolhub.test", "secret123");

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/mfa/verify");
    });
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it("carries a same-origin next param through the second-factor page", async () => {
    mockGet.mockReturnValue("/platform/plans");
    mockLogin.mockResolvedValue({ mfa_required: true, mfa_token: "signed-challenge" });

    renderLoginForm();
    await fillAndSubmit("ops@schoolhub.test", "secret123");

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledTimes(1);
    });
    const target = new URL(String(mockReplace.mock.calls[0]?.[0]), "https://app.schoolhub.test");
    expect(target.pathname).toBe("/mfa/verify");
    expect(target.searchParams.get("next")).toBe("/platform/plans");
  });

  it("lands a platform operator signed in without a challenge on the console", async () => {
    // A platform account not yet enrolled gets a password-only pair; the console then
    // sends it to enrolment.
    const response = makeLoginResponse();
    mockLogin.mockResolvedValue({
      ...response,
      user: { ...response.user, tenant_summary: null, is_platform: true, mfa_enabled: false },
    });

    renderLoginForm();
    await fillAndSubmit("ops@schoolhub.test", "secret123");

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/platform");
    });
  });

  it("redirects to a same-origin next param when present", async () => {
    mockGet.mockReturnValue("/students");
    mockLogin.mockResolvedValue(makeLoginResponse());

    renderLoginForm();
    await fillAndSubmit("admin@cityschool.test", "secret123");

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/students");
    });
  });

  it.each(["//evil.example", "/\\evil.example"])(
    "never sends a signed-in user to %s",
    async (next) => {
      mockGet.mockReturnValue(next);
      mockLogin.mockResolvedValue(makeLoginResponse());

      renderLoginForm();
      await fillAndSubmit("admin@cityschool.test", "secret123");

      await waitFor(() => {
        expect(mockReplace).toHaveBeenCalledWith("/dashboard");
      });
    },
  );

  it("drops a protocol-relative next on the way to the second factor", async () => {
    mockGet.mockReturnValue("//evil.example");
    mockLogin.mockResolvedValue({ mfa_required: true, mfa_token: "signed-challenge" });

    renderLoginForm();
    await fillAndSubmit("ops@schoolhub.test", "secret123");

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/mfa/verify");
    });
  });

  it("ignores an off-site next param", async () => {
    mockGet.mockReturnValue("https://evil.example.com");
    mockLogin.mockResolvedValue(makeLoginResponse());

    renderLoginForm();
    await fillAndSubmit("admin@cityschool.test", "secret123");

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/dashboard");
    });
  });

  it("maps a field-level API error onto the matching form field", async () => {
    mockLogin.mockRejectedValue(
      new ApiError({
        code: "validation_error",
        message: "Invalid",
        status: 422,
        url: "/login",
        details: [{ field: "identifier", issue: "No account with that identifier." }],
      }),
    );

    renderLoginForm();
    await fillAndSubmit("nobody", "secret123");

    await waitFor(() => {
      expect(screen.getByText("No account with that identifier.")).toBeInTheDocument();
    });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("shows the generic error banner on 401", async () => {
    mockLogin.mockRejectedValue(
      new ApiError({
        code: "unauthenticated",
        message: "bad credentials",
        status: 401,
        url: "/login",
      }),
    );

    renderLoginForm();
    await fillAndSubmit("admin@cityschool.test", "wrong");

    await waitFor(() => {
      expect(
        screen.getByText("We could not sign you in. Check your details and try again."),
      ).toBeInTheDocument();
    });
  });

  it("says on a 401 that sign-in may be paused, and what ends the pause", async () => {
    mockLogin.mockRejectedValue(
      new ApiError({
        code: "invalid_credentials",
        message: "Incorrect credentials.",
        status: 401,
        url: "/login",
      }),
    );

    renderLoginForm();
    await fillAndSubmit("admin@cityschool.test", "wrong");

    expect(
      await screen.findByText(/pauses for up to 15 minutes.*reset your password/i),
    ).toBeVisible();
  });

  it("does not speak of a pause when the server failed", async () => {
    mockLogin.mockRejectedValue(
      new ApiError({ code: "server_error", message: "boom", status: 500, url: "/login" }),
    );

    renderLoginForm();
    await fillAndSubmit("admin@cityschool.test", "secret123");

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText(/pauses for up to 15 minutes/i)).not.toBeInTheDocument();
  });

  it("shows a mapped error message for a known error code", async () => {
    mockLogin.mockRejectedValue(
      new ApiError({ code: "server_error", message: "boom", status: 500, url: "/login" }),
    );

    renderLoginForm();
    await fillAndSubmit("admin@cityschool.test", "secret123");

    await waitFor(() => {
      expect(
        screen.getByText("Something went wrong on our side. The team has been notified."),
      ).toBeInTheDocument();
    });
  });

  it("sends the school parsed against the runtime platform domain", async () => {
    mockLogin.mockResolvedValue(makeLoginResponse());
    mockParseTenantSlug.mockImplementationOnce((_host, domain) =>
      domain === "runtime.example" ? "demo" : null,
    );

    renderLoginForm(<LoginForm />, { ...TEST_RUNTIME_CONFIG, platformDomain: "runtime.example" });
    await fillAndSubmit("admin@cityschool.test", "secret123");

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalled();
    });
    expect(mockParseTenantSlug).toHaveBeenCalledWith(window.location.hostname, "runtime.example");
    expect(mockLogin.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ school: "demo" }));
  });
});
