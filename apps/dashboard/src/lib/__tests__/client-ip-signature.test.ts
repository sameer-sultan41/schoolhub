/** @jest-environment node */
import { clientIpFromForwardedFor, signClientIp } from "../client-ip-signature";

describe("clientIpFromForwardedFor", () => {
  it.each<[string | null, number, string | null]>([
    ["198.51.100.1, 203.0.113.7, 10.0.0.2", 2, "203.0.113.7"],
    ["198.51.100.1", 2, "198.51.100.1"],
    // Without the depth-0 guard, `.at(-0)` would return the first (client-written) entry.
    ["198.51.100.1, 10.0.0.2", 0, null],
    ["198.51.100.1, 10.0.0.2", -1, null],
    [null, 2, null],
    ["not-an-ip, 10.0.0.2", 2, null],
    ["2001:db8::1, 10.0.0.2", 2, "2001:db8::1"],
  ])("%s at depth %i → %s", (header, depth, expected) => {
    expect(clientIpFromForwardedFor(header, depth)).toBe(expected);
  });
});

describe("signClientIp", () => {
  // The same vector as apps/api/tests/test_client_ip.py, so the two sides cannot drift.
  it("matches the shared HMAC vector", () => {
    expect(
      signClientIp("203.0.113.7", "schoolhub-client-ip-test-vector-key-01", 1_700_000_000),
    ).toEqual({
      ip: "203.0.113.7",
      signature: "t=1700000000,v1=2d116cf9bf1c28f3c9c5915d7bc52f9155b649d66c636bc525185d5ef90b72ee",
    });
  });
});
