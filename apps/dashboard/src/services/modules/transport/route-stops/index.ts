import {
  createRouteStop,
  deleteRouteStop,
  fetchRouteStops,
  reorderRouteStops,
  updateRouteStop,
} from "./route-stops-service";

export const RouteStopsService = {
  fetchRouteStops,
  createRouteStop,
  updateRouteStop,
  deleteRouteStop,
  reorderRouteStops,
};
export type {
  RouteStopInput,
  RouteStopRecord,
  RouteStopUpdateInput,
  RouteStopWarning,
} from "./route-stops-type";
