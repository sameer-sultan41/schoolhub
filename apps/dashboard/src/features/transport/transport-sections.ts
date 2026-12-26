import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";
import {
  ALL_ROUTES_KEYS,
  ASSIGNMENT_KEYS,
  DRIVER_KEYS,
  MAINTENANCE_KEYS,
  ROUTE_KEYS,
  TRANSPORT_REPORT_KEYS,
  TRANSPORT_SETTINGS_KEYS,
  VEHICLE_KEYS,
} from "@/features/transport/transport-permissions";

/**
 * The one list of Transport sections, in tab order: tabs, the `/transport` landing and the
 * sidebar's children all derive from it. Each is gated on its own `.view` key (`transport.md` §4);
 * the API also refuses every transport route while `module.transport` is off.
 */
export const TRANSPORT_SECTIONS = [
  // First, so a driver or attendant lands on it.
  {
    href: Paths.TRANSPORT_MY_ROUTE,
    labelKey: "nav.myRoute",
    menuTitle: "My route",
    permission: ROUTE_KEYS.view,
    hiddenFromHolders: ALL_ROUTES_KEYS,
  },
  {
    href: Paths.TRANSPORT_ROUTES,
    labelKey: "nav.routes",
    menuTitle: "Routes",
    permission: ROUTE_KEYS.view,
  },
  {
    href: Paths.TRANSPORT_ASSIGNMENTS,
    labelKey: "nav.assignments",
    menuTitle: "Riders",
    permission: ASSIGNMENT_KEYS.view,
  },
  {
    href: Paths.TRANSPORT_VEHICLES,
    labelKey: "nav.vehicles",
    menuTitle: "Vehicles",
    permission: VEHICLE_KEYS.view,
  },
  {
    href: Paths.TRANSPORT_DRIVERS,
    labelKey: "nav.drivers",
    menuTitle: "Drivers and attendants",
    permission: DRIVER_KEYS.view,
  },
  {
    href: Paths.TRANSPORT_MAINTENANCE,
    labelKey: "nav.maintenance",
    menuTitle: "Vehicle maintenance",
    permission: MAINTENANCE_KEYS.view,
  },
  {
    href: Paths.TRANSPORT_REPORTS,
    labelKey: "nav.reports",
    menuTitle: "Transport reports",
    permission: TRANSPORT_REPORT_KEYS.view,
  },
  {
    href: Paths.TRANSPORT_SETTINGS,
    labelKey: "nav.settings",
    menuTitle: "Transport settings",
    permission: TRANSPORT_SETTINGS_KEYS.view,
  },
] as const satisfies readonly ModuleSection[];
