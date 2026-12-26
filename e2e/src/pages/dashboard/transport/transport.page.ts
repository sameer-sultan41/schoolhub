import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** What every transport screen shares: its table, its dialogs and their selects. See
 * `apps/dashboard/src/features/transport/`. */
abstract class TransportPage extends BasePage {
  row(name: string): Locator {
    return this.page.getByRole("row").filter({ hasText: name });
  }

  button(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  /** The open form dialog, named by its title. */
  dialog(title: string): Locator {
    return this.page.getByRole("dialog", { name: title, exact: true });
  }

  /** The open confirm, named by its question. */
  confirm(title: string): Locator {
    return this.page.getByRole("alertdialog", { name: title, exact: true });
  }

  /** A filter on the list, or a select in `scope`. */
  select(label: string, scope: Locator = this.page.locator("body")): Locator {
    return scope.getByRole("combobox", { name: label, exact: true });
  }

  /** `option` is the whole label, or a pattern where part of it varies (the seats left). */
  async pick(label: string, option: string | RegExp, scope?: Locator): Promise<void> {
    await this.select(label, scope).click();
    await this.page.getByRole("option", { name: option, exact: true }).click();
  }
}

/** `/transport/vehicles`: the fleet, its documents and expiry dates. */
export class TransportVehiclesPage extends TransportPage {
  readonly path = "/transport/vehicles";
}

/** `/transport/drivers`: drivers, conductors and attendants. */
export class TransportDriversPage extends TransportPage {
  readonly path = "/transport/drivers";

  /** Picks a staff member in the register dialog's search popover. */
  async pickStaff(name: string): Promise<void> {
    await this.button("Staff member Choose staff member").click();
    await this.page.getByRole("button", { name }).last().click();
  }
}

/** `/transport/assignments`: who rides on which route, and the requests to decide. */
export class TransportRidersPage extends TransportPage {
  readonly path = "/transport/assignments";

  /** The approver's queue above the list. */
  get queue(): Locator {
    return this.page.getByRole("region", { name: "Requests to approve" });
  }

  /** Picks a student in the assign dialog's search popover. Pass `search` where the first page
   * of students may not hold them. */
  async pickStudent(name: string, search?: string): Promise<void> {
    await this.button("Student Choose a student").click();
    if (search !== undefined) {
      await this.page.getByRole("textbox", { name: "Search students", exact: true }).fill(search);
    }
    await this.page.getByRole("button", { name }).last().click();
  }
}

/** `/transport/routes` and one route's page: its cover, crew and stops. */
export class TransportRoutesPage extends TransportPage {
  readonly path = "/transport/routes";

  routePath(routeId: string): string {
    return `${this.path}/${routeId}`;
  }

  get stops(): Locator {
    return this.page.getByRole("list", { name: "Route stops" }).getByRole("listitem");
  }

  stop(name: string): Locator {
    return this.page.getByRole("listitem", { name, exact: true });
  }
}

/** `/transport/maintenance`: the work planned and done on each vehicle. */
export class TransportMaintenancePage extends TransportPage {
  readonly path = "/transport/maintenance";
}

/** `/transport/reports`: four reports, each run and exported from its own tab. */
export class TransportReportsPage extends TransportPage {
  readonly path = "/transport/reports";

  kindTab(name: string): Locator {
    return this.page.getByRole("tab", { name, exact: true });
  }

  table(report: string): Locator {
    return this.page.getByRole("table", { name: `${report} report` });
  }
}

/** `/transport/my-route`: a driver's or attendant's own riders today. Opened through
 * `/transport`, which sends a crew member there. */
export class TransportMyRoutePage extends TransportPage {
  readonly path = "/transport";

  route(name: string): Locator {
    return this.page.getByRole("region", { name, exact: true });
  }

  get riders(): Locator {
    return this.page.getByRole("list", { name: "Riders" }).getByRole("listitem");
  }
}
