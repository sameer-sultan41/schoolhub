/** The transport keys the dashboard gates on (`transport.md` §4). Hiding a control is a courtesy;
 * the API enforces. */

export const VEHICLE_KEYS = {
  view: "transport.vehicle.view",
  create: "transport.vehicle.create",
  update: "transport.vehicle.update",
  /** Retires a vehicle: the fleet has no hard delete. */
  delete: "transport.vehicle.delete",
} as const;

export const DRIVER_KEYS = {
  view: "transport.driver.view",
  create: "transport.driver.create",
  update: "transport.driver.update",
} as const;

export const ROUTE_KEYS = {
  view: "transport.route.view",
  create: "transport.route.create",
  /** Stops, their order and `:allocate` too. Without it a viewer sees only the routes they run. */
  update: "transport.route.update",
  delete: "transport.route.delete",
} as const;

export const ASSIGNMENT_KEYS = {
  /** A viewer with neither key below nor `transport.route.update` sees only their own riders. */
  view: "transport.assignment.view",
  /** Assigns, changes, ends and deletes. */
  assign: "transport.assignment.assign",
  /** Decides requests, never the holder's own. A school admin holds it without a route key. */
  approve: "transport.assignment.approve",
} as const;

export const MAINTENANCE_KEYS = {
  view: "transport.maintenance.view",
  create: "transport.maintenance.create",
  /** Starts, completes, cancels and corrects a reading too. */
  update: "transport.maintenance.update",
} as const;

export const TRANSPORT_REPORT_KEYS = {
  view: "transport.report.view",
  export: "transport.report.export",
} as const;

/** Either key shows its holder every route in scope; without both, a viewer sees only the routes
 * they run (`narrow_routes`). */
export const ALL_ROUTES_KEYS = [ROUTE_KEYS.update, TRANSPORT_REPORT_KEYS.view] as const;

/** Finance's key: Bill now for a month's riders, from the billing reconciliation. */
export const BILL_RIDERS_KEY = "fees.invoice.create";

export const TRIP_ALERT_CREATE_KEY = "transport.trip-alert.create";

/** Inventory's key: a job names its workshop from the suppliers. */
export const SUPPLIER_VIEW_KEY = "inventory.supplier.view";

export const TRANSPORT_SETTINGS_KEYS = {
  view: "transport.settings.view",
  update: "transport.settings.update",
  /** Turning assignment approval on or off needs this one as well. */
  approval: "school.settings.update",
} as const;
