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

export const TRANSPORT_SETTINGS_KEYS = {
  view: "transport.settings.view",
  update: "transport.settings.update",
  /** Turning assignment approval on or off needs this one as well. */
  approval: "school.settings.update",
} as const;
