import {
  allocateRoute,
  createRoute,
  deleteRoute,
  fetchRoute,
  fetchRoutePage,
  updateRoute,
} from "./routes-service";

export const TransportRoutesService = {
  fetchRoutePage,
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
  RouteUpdateInput,
} from "./routes-type";
