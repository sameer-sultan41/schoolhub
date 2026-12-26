import type { PermissionKey } from "@schoolhub/types";

import { permittedSections } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";
import { buildUser } from "@/test-utils";

import { TRANSPORT_SECTIONS } from "../transport-sections";

const VIEW: PermissionKey = "transport.route.view";

describe("the transport sections", () => {
  it.each([
    ["a crew member", [VIEW], Paths.TRANSPORT_MY_ROUTE],
    ["a manager", [VIEW, "transport.route.update"], Paths.TRANSPORT_ROUTES],
    ["a report reader", [VIEW, "transport.report.view"], Paths.TRANSPORT_ROUTES],
  ] as const)("send %s, with those keys only, to their first screen", (_who, keys, first) => {
    expect(permittedSections(TRANSPORT_SECTIONS, buildUser([...keys]))[0]?.href).toBe(first);
  });
});
