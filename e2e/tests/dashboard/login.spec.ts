import { LOCALE_COOKIE_NAME } from "@/constants";
import { env } from "@/env";
import { authModule, dashboardHomeModule } from "@/mocks";
import { expect, test } from "@/fixtures";

const CREDENTIALS = {
  identifier: "admin@cityschool.test",
  password: "correct-horse-battery-staple",
};

test.describe("sign in", () => {
  test("carries the platform's own name as its logo", async ({ mockApi, loginPage }) => {
    mockApi.use(authModule({ credentials: CREDENTIALS, signedOut: true }));
    await loginPage.goto();

    await expect(loginPage.logo).toBeVisible();
    // Text, not an image's alt: the template's logo was a picture.
    await expect(loginPage.logo).toHaveText("SchoolHub");
  });

  test("keeps the logo's name in Latin letters in Urdu", async ({ page, mockApi, loginPage }) => {
    await page
      .context()
      .addCookies([{ name: LOCALE_COOKIE_NAME, value: "ur", url: env.DASHBOARD_URL }]);
    mockApi.use(authModule({ credentials: CREDENTIALS, signedOut: true }));
    await loginPage.goto();

    await expect(page.locator("html")).toHaveAttribute("lang", "ur");
    await expect(loginPage.logo).toHaveText("SchoolHub");
  });

  test("sends an anonymous visitor to /login and remembers where they were going", async ({
    page,
    loginPage,
  }) => {
    await page.goto("/dashboard");

    await expect(page).toHaveURL("/login?next=%2Fdashboard");
    await expect(loginPage.identifier).toBeVisible();
  });

  test("surfaces the API's rejection without revealing which field was wrong", async ({
    mockApi,
    loginPage,
  }) => {
    mockApi.use(authModule({ credentials: CREDENTIALS, signedOut: true }));
    await loginPage.goto();

    await loginPage.signIn({ ...CREDENTIALS, password: "wrong-password" });

    // A message naming the identifier would let an attacker enumerate accounts.
    await expect(
      loginPage.error("We could not sign you in. Check your details and try again."),
    ).toBeVisible();
    await expect(loginPage.identifier).toHaveValue(CREDENTIALS.identifier);
  });

  test("blocks submission until both fields are filled", async ({ mockApi, loginPage }) => {
    mockApi.use(authModule({ credentials: CREDENTIALS, signedOut: true }));
    await loginPage.goto();

    await loginPage.submit.click();

    // Wait for the client-side validation to land before asserting the negative, or
    // the call count is read before the click has been processed.
    await expect(loginPage.identifier).toHaveAttribute("aria-invalid", "true");
    expect(mockApi.countCalls("POST", "/auth/login")).toBe(0);
  });

  test("signs in and lands on the dashboard", async ({ page, mockApi, loginPage }) => {
    mockApi.use(authModule({ credentials: CREDENTIALS, signedOut: true }), dashboardHomeModule());
    await loginPage.goto();

    await loginPage.signIn(CREDENTIALS);

    await expect(page).toHaveURL("/dashboard");
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  });

  test("honours ?next= after a successful sign in", async ({ page, mockApi, loginPage }) => {
    mockApi.use(authModule({ credentials: CREDENTIALS, signedOut: true }), dashboardHomeModule());
    await page.goto("/login?next=%2Fdashboard");

    await loginPage.signIn(CREDENTIALS);

    await expect(page).toHaveURL("/dashboard");
  });

  test("sends an already signed-in user away from /login", async ({
    page,
    loginPage,
    signedIn,
  }) => {
    expect(signedIn.full_name).toBeTruthy();

    await loginPage.goto();

    await expect(page).toHaveURL("/dashboard");
  });
});
