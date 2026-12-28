import type { Locator } from "@playwright/test";
import { BasePage } from "../base.page";

/** `/dashboard` — the authenticated landing page and its permission-filtered navigation. */
export class DashboardPage extends BasePage {
  readonly path = "/dashboard";

  get nav(): Locator {
    return this.page.getByRole("navigation", { name: "Primary navigation" });
  }

  /**
   * The desktop sidebar rail specifically, by its own `data-testid`.
   *
   * Not `nav`: that locator's name is `t("nav.primary")`, which is itself translated —
   * fine for an English-locale test, useless for one that renders under `ur`. And a bare
   * `getByRole("navigation")` strict-mode-violates here regardless of locale, because the
   * header breadcrumb is a real, separately-named `nav` landmark on this page too. This is
   * the one control on the page whose testid exists purely to give a locale-independent test
   * something unambiguous to grab.
   */
  get desktopSidebar(): Locator {
    return this.page.getByTestId("app-sidebar-nav");
  }

  /**
   * A navigation entry by its visible label, e.g. `navLink("Fees & Finance")`.
   *
   * Deliberately a link and nothing else: a module with no route yet renders as a disabled
   * button instead, so a `toHaveCount(0)` here still means "there is nothing to click"
   * without this locator having to know which modules are built.
   */
  navLink(name: string): Locator {
    return this.nav.getByRole("link", { name });
  }

  /**
   * A collapsible navigation group by its visible label, e.g. `navGroup("Academics")`.
   *
   * A button, not a link: it has no route of its own and only opens its children, which stay
   * out of the DOM until it does — so click it before looking for a child with `navLink`.
   */
  navGroup(name: string): Locator {
    return this.nav.getByRole("button", { name, exact: true });
  }

  /** Opens a screen inside a sidebar group. The group stays open on its own screens, where a
   * second click would close it. */
  async openInGroup(group: string, name: string): Promise<void> {
    await this.navGroup(group).waitFor();
    const link = this.nav.getByRole("link", { name, exact: true });
    if (!(await link.isVisible())) {
      await this.navGroup(group).click();
      // A click on a group still sliding open can miss: its links move under the pointer.
      await this.nav
        .getByRole("region", { name: group, exact: true })
        .evaluate((region) =>
          Promise.allSettled(region.getAnimations().map((animation) => animation.finished)),
        );
    }
    await link.click();
  }

  /**
   * A tab of the bar above a module's screens, e.g. `sectionTab("Promotions")` or
   * `sectionTab("Week grid", "Timetable")`: only the sections the viewer may open are in it.
   */
  sectionTab(
    name: string,
    module: "Academics" | "Timetable" | "Attendance" | "Examinations" | "Transport" = "Academics",
  ): Locator {
    return this.page
      .getByRole("navigation", { name: `${module} sections`, exact: true })
      .getByRole("link", { name, exact: true });
  }

  /** The avatar button in the header; the account menu hangs off it. Scoped to the header: the
   * sidebar still has an "Account" group. */
  get userMenu(): Locator {
    return this.page.getByRole("banner").getByRole("button", { name: "Account", exact: true });
  }

  /**
   * Opens the account menu and hands back the sign-out item.
   *
   * Sign-out lives inside a dropdown now, so the control does not exist in the DOM until
   * the menu opens — returning the locator from the action keeps a spec from reaching for
   * something that is not there yet.
   */
  async openUserMenu(): Promise<Locator> {
    await this.userMenu.click();
    // A plain button in the panel's footer, not a menuitem.
    return this.page.getByRole("button", { name: "Sign out", exact: true });
  }

  /**
   * Banner shown while a support user is impersonating this account.
   *
   * Matched by name, not by role alone: the shell may hold more than one live region, and
   * a bare `getByRole("status")` would then fail Playwright's strict mode rather than
   * failing on the behaviour the spec cares about. The name is the banner's own short
   * `auth.session.impersonatingLabel`, deliberately separate from the sentence it
   * contains — a live region named after its own content is announced twice.
   */
  get impersonationNotice(): Locator {
    return this.page.getByRole("status", { name: /impersonation/i });
  }

  /**
   * The welcome banner's `h2`, e.g. `welcomeHeading("E2E School Admin")`.
   *
   * The name half only exists once `/auth/me` resolved: while pending the banner is a
   * skeleton and on a failed fetch it reads a bare "Welcome back" (`entry-callout.tsx`),
   * so matching the full text proves the user loaded.
   */
  welcomeHeading(fullName: string): Locator {
    return this.page.getByRole("heading", {
      level: 2,
      name: `Welcome back, ${fullName}`,
      exact: true,
    });
  }

  /**
   * The headline stat card (`ChannelStats`) for a label, matched only while it shows a number.
   *
   * Scoped to the element that wraps the value and the label, and only when that text is
   * `<number><label>`: "Enrolled students", "Classes" and "Campuses" also appear in
   * `Highlights`, where the label comes first or stands alone, so they never match. The `—`
   * placeholder, a skeleton and the error branch do not match either — a stat that has not
   * loaded is a count of 0, not a wrong match.
   */
  statWithNumber(label: string): Locator {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return this.page
      .getByText(label, { exact: true })
      .locator("..")
      .filter({ hasText: new RegExp(`^[\\d,]+${escaped}$`) });
  }

  /** The home's row of figures for today. */
  get today(): Locator {
    return this.page.getByRole("region", { name: "Today", exact: true });
  }

  todayTile(label: string): Locator {
    return this.today.getByRole("listitem").filter({ hasText: label });
  }

  /** The search box of the home's staff grid (`Teams`), which filters the loaded rows client-side. */
  get staffSearch(): Locator {
    return this.page.getByPlaceholder("Search Staff...");
  }

  /**
   * A row of the home's staff grid by the staff member's name. Search first with
   * `staffSearch`: the grid shows five rows a page, newest first, so a seeded row is not
   * guaranteed to be on page one. The search covers one server page (`page_size: 100`,
   * ordered by last name), which a fresh nightly stack never fills; a local stack that has
   * collected 100+ live-created "E2E Cover" teachers can push the seeded row off it.
   */
  staffRow(name: string): Locator {
    return this.page.getByRole("row").filter({ hasText: name });
  }
}
