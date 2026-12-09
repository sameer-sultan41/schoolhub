/**
 * @jest-environment node
 *
 * `apiClient` refuses to run on the server, where it would call the public API root without
 * a token. jsdom always defines `window`, so the server branch is exercised here under Node.
 */
import { setRuntimeConfig } from "../runtime-config";

describe("apiClient on the server", () => {
  it("throws on a request instead of calling the public API root", async () => {
    expect(typeof window).toBe("undefined");
    const fetchSpy = jest.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    // Importing it is harmless: client components that import it still render on the server.
    const { apiClient } = await import("../auth");
    // What RuntimeConfigProvider records during SSR; it must not make the request go out.
    setRuntimeConfig({ apiBaseUrl: "https://api.public.example/api/v1", platformDomain: "one" });

    await expect(apiClient.get("/students")).rejects.toThrow(
      "apiClient is browser-only; server code calls the API with env.API_BASE_URL",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
