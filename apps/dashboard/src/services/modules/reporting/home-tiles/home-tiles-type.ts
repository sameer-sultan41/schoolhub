import type { ApiSchemas } from "@schoolhub/api-client";

/** One tile of the home page: what it is called and the report it opens. */
export type HomeTile = ApiSchemas["Tile"];
export type HomeTileKey = ApiSchemas["TileKeyEnum"];
/** A tile's figures, read on `as_of`, the school's date. */
export type HomeTileReading = ApiSchemas["TileReading"];
export type HomeTileFigure = ApiSchemas["TileFigure"];
