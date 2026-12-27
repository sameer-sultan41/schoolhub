import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { MenuConfig } from "@schoolhub/ui";

import { collectMenuPaths, filterMenuByAccess } from "@/app/(app)/shell/menu-access";
import { Paths } from "@/config/paths";
import { buildUser } from "@/test-utils";

import { MENU_SIDEBAR } from "../menu-config";

function websiteGroup(menu: MenuConfig) {
  return menu.find((item) => item.title === "Website");
}

/** The address of every page under `app/`, without its route groups: `(app)/staff` is `/staff`. */
function pageAddresses(directory: string, address = ""): string[] {
  const own = existsSync(join(directory, "page.tsx")) ? [address || "/"] : [];
  const nested = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap(({ name }) =>
      pageAddresses(join(directory, name), name.startsWith("(") ? address : `${address}/${name}`),
    );
  return [...own, ...nested];
}

describe("MENU_SIDEBAR", () => {
  it("lists only addresses that have a page", () => {
    const pages = new Set(pageAddresses(join(__dirname, "../../app")));

    expect(pages).toContain(Paths.STAFF);
    expect(collectMenuPaths(MENU_SIDEBAR).filter((path) => !pages.has(path))).toEqual([]);
  });

  it("gives every entry an address or entries of its own", () => {
    const leadsNowhere = (items: MenuConfig): MenuConfig =>
      items.flatMap((item) =>
        item.children?.length
          ? leadsNowhere(item.children)
          : item.heading || item.path
            ? []
            : [item],
      );

    expect(leadsNowhere(MENU_SIDEBAR).map((item) => item.title)).toEqual([]);
  });

  it("shows an account with no keys the dashboard and nothing to open besides it", () => {
    const menu = filterMenuByAccess(MENU_SIDEBAR, buildUser([]));

    expect(menu.filter((item) => !item.heading).map((item) => item.title)).toEqual(["Dashboard"]);
  });
});

describe("MENU_SIDEBAR's Website group", () => {
  it("shows every content section, and no site section, to a content reader", () => {
    const group = websiteGroup(filterMenuByAccess(MENU_SIDEBAR, buildUser(["website.page.view"])));

    expect(group?.children?.map((child) => [child.title, child.path])).toEqual([
      ["Overview", Paths.WEBSITE],
      ["Pages", Paths.WEBSITE_PAGES],
      ["News", Paths.WEBSITE_NEWS],
      ["Events", Paths.WEBSITE_EVENTS],
      ["Gallery", Paths.WEBSITE_GALLERY],
    ]);
  });

  it("shows it_admin every section its seeded keys open", () => {
    // `it_admin`: `PAGE_READERS`, `SITE_ADMINS` and `DOMAIN_ADMINS` (`website_cms/permissions.py`).
    const user = buildUser([
      "website.page.view",
      "website.navigation.update",
      "website.settings.update",
      "website.seo.update",
      "website.custom-domain.create",
      "website.custom-domain.update",
      "website.custom-domain.delete",
    ]);
    const group = websiteGroup(filterMenuByAccess(MENU_SIDEBAR, user));

    expect(group?.children?.map((child) => [child.title, child.path])).toEqual([
      ["Overview", Paths.WEBSITE],
      ["Pages", Paths.WEBSITE_PAGES],
      ["News", Paths.WEBSITE_NEWS],
      ["Events", Paths.WEBSITE_EVENTS],
      ["Gallery", Paths.WEBSITE_GALLERY],
      ["Navigation", Paths.WEBSITE_NAVIGATION],
      ["Settings", Paths.WEBSITE_SETTINGS],
      ["SEO", Paths.WEBSITE_SEO],
      ["Domains", Paths.WEBSITE_DOMAINS],
    ]);
  });

  it("shows only the section a single site key opens", () => {
    const group = websiteGroup(filterMenuByAccess(MENU_SIDEBAR, buildUser(["website.seo.update"])));

    expect(group?.children?.map((child) => child.title)).toEqual(["SEO"]);
  });

  it("shows no Website group to a user with no website key", () => {
    const menu = filterMenuByAccess(
      MENU_SIDEBAR,
      buildUser(["communication.thread.view", "fees.invoice.view"]),
    );

    expect(websiteGroup(menu)).toBeUndefined();
  });

  it("shows no Website group while the user is still loading", () => {
    expect(websiteGroup(filterMenuByAccess(MENU_SIDEBAR, undefined))).toBeUndefined();
  });

  it("shows a reception user only the contact inbox", () => {
    // `reception` holds only the inbox keys (`website_cms/permissions.py`: `INBOX_STAFF`).
    const user = buildUser([
      "website.contact-submission.view",
      "website.contact-submission.update",
    ]);
    const group = websiteGroup(filterMenuByAccess(MENU_SIDEBAR, user));

    expect(group?.children?.map((child) => [child.title, child.path])).toEqual([
      ["Contact inbox", Paths.WEBSITE_INBOX],
    ]);
  });

  it("shows a school owner only Domains", () => {
    // `school_owner` holds only the domain keys (`DOMAIN_ADMINS`); §4 has no view key for them.
    const user = buildUser([
      "website.custom-domain.create",
      "website.custom-domain.update",
      "website.custom-domain.delete",
    ]);
    const group = websiteGroup(filterMenuByAccess(MENU_SIDEBAR, user));

    expect(group?.children?.map((child) => [child.title, child.path])).toEqual([
      ["Domains", Paths.WEBSITE_DOMAINS],
    ]);
  });

  it("opens Domains with either key the list reads under, and not with delete alone", () => {
    const withUpdate = buildUser(["website.custom-domain.update"]);
    const deleteOnly = buildUser(["website.custom-domain.delete"]);

    expect(
      websiteGroup(filterMenuByAccess(MENU_SIDEBAR, withUpdate))?.children?.map(
        (child) => child.title,
      ),
    ).toEqual(["Domains"]);
    expect(websiteGroup(filterMenuByAccess(MENU_SIDEBAR, deleteOnly))).toBeUndefined();
  });
});

describe("MENU_SIDEBAR's Admissions group", () => {
  const admissionsGroup = (menu: MenuConfig) => menu.find((item) => item.title === "Admissions");

  it("menu shows Admissions only with an admissions.* key", () => {
    const withKey = filterMenuByAccess(MENU_SIDEBAR, buildUser(["admissions.campaign.view"]));
    const withoutKey = filterMenuByAccess(
      MENU_SIDEBAR,
      buildUser(["fees.invoice.view", "timetable.timetable.view"]),
    );

    expect(admissionsGroup(withKey)?.children?.map((child) => [child.title, child.path])).toEqual([
      ["Campaigns", Paths.ADMISSIONS_CAMPAIGNS],
    ]);
    expect(admissionsGroup(withoutKey)).toBeUndefined();
    expect(admissionsGroup(filterMenuByAccess(MENU_SIDEBAR, undefined))).toBeUndefined();
  });

  it("gives the front desk Enquiries and Leads, without Campaigns", () => {
    const reception = filterMenuByAccess(
      MENU_SIDEBAR,
      buildUser(["admissions.enquiry.view", "admissions.lead.view"]),
    );

    expect(admissionsGroup(reception)?.children?.map((child) => [child.title, child.path])).toEqual(
      [
        ["Enquiries", Paths.ADMISSIONS_ENQUIRIES],
        ["Leads", Paths.ADMISSIONS_LEADS],
      ],
    );
  });

  it("lists Applications for a holder of application.view", () => {
    const admissions = filterMenuByAccess(MENU_SIDEBAR, buildUser(["admissions.application.view"]));

    expect(
      admissionsGroup(admissions)?.children?.map((child) => [child.title, child.path]),
    ).toEqual([["Applications", Paths.ADMISSIONS_APPLICATIONS]]);
  });
});

describe("MENU_SIDEBAR's HR group", () => {
  const hrGroup = (menu: MenuConfig) => menu.find((item) => item.title === "HR");

  it("shows My leave, and Approvals for a `reports_to` manager, to a staff member who may request leave", () => {
    const group = hrGroup(filterMenuByAccess(MENU_SIDEBAR, buildUser(["hr.leave-request.create"])));

    expect(group?.children?.map((child) => [child.title, child.path])).toEqual([
      ["My leave", Paths.HR_MY_LEAVE],
      ["Approvals", Paths.HR_APPROVALS],
    ]);
  });

  it("shows no HR group to a user with no hr key", () => {
    expect(
      hrGroup(filterMenuByAccess(MENU_SIDEBAR, buildUser(["attendance.leave-request.view"]))),
    ).toBeUndefined();
  });
});

describe("MENU_SIDEBAR's Transport group", () => {
  const transportItems = (...keys: Parameters<typeof buildUser>[0]) =>
    filterMenuByAccess(MENU_SIDEBAR, buildUser(keys))
      .find((item) => item.title === "Transport")
      ?.children?.map((child) => [child.title, child.path]);

  it.each([
    ["transport.vehicle.view", "Vehicles", Paths.TRANSPORT_VEHICLES],
    ["transport.driver.view", "Drivers and attendants", Paths.TRANSPORT_DRIVERS],
    ["transport.assignment.view", "Riders", Paths.TRANSPORT_ASSIGNMENTS],
    ["transport.maintenance.view", "Vehicle maintenance", Paths.TRANSPORT_MAINTENANCE],
    ["transport.report.view", "Transport reports", Paths.TRANSPORT_REPORTS],
    ["transport.settings.view", "Transport settings", Paths.TRANSPORT_SETTINGS],
  ] as const)("shows only the section %s opens", (key, title, path) => {
    expect(transportItems(key)).toEqual([[title, path]]);
  });

  it("puts My route first for a crew member, and leaves it out for whoever sees every route", () => {
    expect(transportItems("transport.route.view")).toEqual([
      ["My route", Paths.TRANSPORT_MY_ROUTE],
      ["Routes", Paths.TRANSPORT_ROUTES],
    ]);
    for (const key of ["transport.route.update", "transport.report.view"] as const) {
      const titles = transportItems("transport.route.view", key)?.map(([title]) => title);
      expect(titles).toContain("Routes");
      expect(titles).not.toContain("My route");
    }
  });

  it("shows no Transport group to a user with no transport key", () => {
    expect(transportItems("fees.report.view")).toBeUndefined();
  });
});

describe("MENU_SIDEBAR's Library group", () => {
  const libraryGroup = (menu: MenuConfig) => menu.find((item) => item.title === "Library");

  it("shows each section only with its own read key", () => {
    const pathsFor = (...keys: Parameters<typeof buildUser>[0]) =>
      libraryGroup(filterMenuByAccess(MENU_SIDEBAR, buildUser(keys)))?.children?.map(
        (child) => child.path,
      );

    expect(pathsFor("library.book.view")).toEqual([
      Paths.LIBRARY_CATALOGUE,
      Paths.LIBRARY_CATEGORIES,
    ]);
    expect(pathsFor("library.settings.view")).toEqual([Paths.LIBRARY_SETTINGS]);
    expect(pathsFor("library.book.issue")).toEqual([Paths.LIBRARY_DESK]);
    expect(pathsFor("library.book.return")).toEqual([Paths.LIBRARY_DESK]);
    expect(pathsFor("library.member.view")).toEqual([Paths.LIBRARY_LOANS, Paths.LIBRARY_MEMBERS]);
    expect(pathsFor("library.fine.view")).toEqual([Paths.LIBRARY_FINES]);
    // Every role holds this one, for its own loans.
    expect(pathsFor("library.issue.view")).toBeUndefined();
    expect(pathsFor("library.stock-audit.view")).toEqual([Paths.LIBRARY_STOCK_AUDITS]);
    expect(pathsFor("library.report.view")).toEqual([Paths.LIBRARY_REPORTS]);
    expect(pathsFor("library.fine-report.view")).toEqual([Paths.LIBRARY_REPORTS]);
    expect(pathsFor("fees.invoice.view")).toBeUndefined();
  });
});

describe("MENU_SIDEBAR's Reports group", () => {
  const reportsGroup = (...keys: Parameters<typeof buildUser>[0]) =>
    filterMenuByAccess(MENU_SIDEBAR, buildUser(keys)).find((item) => item.title === "Reports");

  it("shows only with the run key: a module's own report key is not enough", () => {
    expect(reportsGroup("reports.report.run")?.children?.map((child) => child.path)).toEqual([
      Paths.REPORTS,
    ]);
    expect(reportsGroup("reports.report.export")).toBeUndefined();
    expect(reportsGroup("fees.report.view")).toBeUndefined();
  });

  it("adds the saved reports and the schedules, each by its own key", () => {
    const pathsFor = (...keys: Parameters<typeof buildUser>[0]) =>
      reportsGroup("reports.report.run", ...keys)?.children?.map((child) => child.path);

    expect(pathsFor("reports.saved-report.view")).toEqual([Paths.REPORTS, Paths.REPORTS_SAVED]);
    expect(pathsFor("reports.report-schedule.view")).toEqual([
      Paths.REPORTS,
      Paths.REPORTS_SCHEDULES,
    ]);
  });
});

describe("MENU_SIDEBAR's Inventory group", () => {
  const inventoryGroup = (menu: MenuConfig) => menu.find((item) => item.title === "Inventory");

  it("shows a librarian Suppliers alone", () => {
    const menu = filterMenuByAccess(MENU_SIDEBAR, buildUser(["inventory.supplier.view"]));

    expect(inventoryGroup(menu)?.children?.map((child) => [child.title, child.path])).toEqual([
      ["Suppliers", Paths.INVENTORY_SUPPLIERS],
    ]);
  });

  it("shows no group to a holder of an inventory key that opens no section", () => {
    const menu = filterMenuByAccess(MENU_SIDEBAR, buildUser(["inventory.stock-request.create"]));

    expect(inventoryGroup(menu)).toBeUndefined();
  });
});
