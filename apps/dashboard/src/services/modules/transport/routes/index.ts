import {
  allocateRoute,
  createRoute,
  deleteRoute,
  fetchActiveRoutes,
  fetchRoute,
  fetchRoutePage,
  updateRoute,
} from "./routes-service";

export const TransportRoutesService = {
  fetchRoutePage,
  fetchActiveRoutes,
  fetchRoute,
  createRoute,
  updateRoute,
  deleteRoute,
  allocateRoute,
};
export type {
  AllocateRouteInput,
  RouteInput,
  RouteRecord,
  RouteShift,
  RoutesQuery,
  RouteUncoveredReason,
} from "./routes-type";
