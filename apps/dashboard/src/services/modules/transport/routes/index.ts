import {
  allocateRoute,
  createRoute,
  deleteRoute,
  downloadManifest,
  fetchActiveRoutes,
  fetchManifest,
  fetchRoute,
  fetchRoutePage,
  reportDelay,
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
  fetchManifest,
  downloadManifest,
  reportDelay,
};
export type {
  AllocateRouteInput,
  DelayReported,
  ReportDelayInput,
  RouteDelayReason,
  RouteInput,
  RouteManifest,
  RouteRecord,
  RouteShift,
  RoutesQuery,
  RouteUncoveredReason,
  TripShift,
} from "./routes-type";
