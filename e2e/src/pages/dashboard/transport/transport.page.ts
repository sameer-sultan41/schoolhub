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

  async pick(label: string, option: string, scope?: Locator): Promise<void> {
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

  /** Picks a student in the assign dialog's search popover. */
  async pickStudent(name: string): Promise<void> {
    await this.button("Student Choose a student").click();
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
