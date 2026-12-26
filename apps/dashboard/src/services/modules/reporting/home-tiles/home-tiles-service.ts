import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { HomeTile, HomeTileReading } from "./home-tiles-type";

/** The home page's figures (`/dashboards/home`), called as `Services.homeTiles.*`. */

const paths = endpoints.reporting.homeTiles;

/** The tiles the caller may see, in their role's order. */
export async function fetchTiles(): Promise<HomeTile[]> {
  const { data } = await apiClient.get<HomeTile[]>(paths.list);
  return data;
}

/** One tile's figures now. */
export async function fetchTile(key: string): Promise<HomeTileReading> {
  const { data } = await apiClient.get<HomeTileReading>(paths.detail(key));
  return data;
}
