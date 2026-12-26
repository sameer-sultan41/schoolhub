/** The route-stops module's constants. */

export const ROUTE_STOPS_RESOURCE = "route-stops";

/** `RouteStop.name`'s length. */
export const ROUTE_STOP_NAME_MAX = 150;
export const LATITUDE_LIMIT = 90;
export const LONGITUDE_LIMIT = 180;
/** A time input's `HH:MM`; the API answers `HH:MM:SS`. */
export const TIME_INPUT_LENGTH = 5;

/** The fields a server error may name, shown under their input. */
export const ROUTE_STOP_ERROR_FIELDS = [
  "name",
  "pickup_time",
  "drop_time",
  "latitude",
  "longitude",
  "fee_amount",
] as const;
