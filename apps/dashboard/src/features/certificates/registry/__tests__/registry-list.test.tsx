import { act, screen, waitFor, within } from "@testing-library/react";

import {
  asUser,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import {
  DUPLICATE_ID,
  DUPLICATE_SERIAL,
  issuedCertificate,
  SERIAL,
} from "@/services/modules/certificate-registry/__tests__/certificate-registry-fixtures";
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";
import { CURRENT_SESSION } from "@/test-fixtures/academics";
import { lastArg, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";

import { RegistryScreen } from "../registry-screen";
import {
  fetchCertificatePage,
  fetchSchoolSettings,
  ISSUER,
  REGISTRY_URL,
  REGISTRY_VIEWER,
  REVOKER,
  stubRegistry,
} from "./registry-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>(
      "../../templates/__tests__/certificates-services-mock",
    )
    .certificatesServicesMock(),
);

const ROW_MENU = `Actions for ${SERIAL}`;

async function openRegistry(rows = [issuedCertificate()]) {
  fetchCertificatePage.mockResolvedValue(numberedPage(rows));
  const user = await renderScreen(<RegistryScreen />);
  if (rows[0]) await screen.findByText(rows[0].serial_number);
  return user;
}

beforeEach(() => {
  stubRegistry();
});

describe("the registry list", () => {
  it("shows each certificate with its holder and the school's own issue date", async () => {
    await openRegistry();

    const row = rowOf(SERIAL);
    expect(row.getByText("Character certificate")).toBeInTheDocument();
    expect(row.getByText("Ayesha Khan")).toBeInTheDocument();
    expect(await row.findByText("December 11th, 2026")).toBeInTheDocument();
    expect(row.getByText("Issued")).toBeInTheDocument();
    expect(row.getByRole("button", { name: `Download ${SERIAL}` })).toBeInTheDocument();
  });

  it("keeps a row's buttons in place when the school's time zone arrives", async () => {
    const settings = deferred<Awaited<ReturnType<typeof fetchSchoolSettings>>>();
    fetchSchoolSettings.mockReturnValue(settings.promise);
    const user = await openRegistry();
    const open = screen.getByRole("button", { name: `Open ${SERIAL}` });
    open.focus();
    // The viewer's own day, until the school's time zone is known.
    expect(rowOf(SERIAL).getByText("December 10th, 2026")).toBeInTheDocument();

    await act(async () => {
      settings.resolve({ timezone: "Asia/Karachi" } as Awaited<typeof settings.promise>);
      await settings.promise;
    });

    expect(await rowOf(SERIAL).findByText("December 11th, 2026")).toBeInTheDocument();
    expect(open).toHaveFocus();
    await user.click(open);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it.each([
    ["Revoked", { status: "revoked", revoked_at: "2026-12-12T08:00:00Z" }],
    ["Expired", { expires_at: "2026-12-12T08:00:00Z" }],
  ] as const)("marks one that is %s", async (badge, overrides) => {
    await openRegistry([issuedCertificate(overrides)]);

    expect(rowOf(SERIAL).getByText(badge)).toBeInTheDocument();
  });

  it("marks a duplicate alone", async () => {
    await openRegistry([
      issuedCertificate(),
      issuedCertificate({ id: DUPLICATE_ID, serial_number: DUPLICATE_SERIAL, is_duplicate: true }),
    ]);

    expect(rowOf(DUPLICATE_SERIAL).getByText("Duplicate")).toBeInTheDocument();
    expect(rowOf(SERIAL).queryByText("Duplicate")).not.toBeInTheDocument();
  });

  it("asks for newest first", async () => {
    await openRegistry();

    expect(lastArg(fetchCertificatePage)).toMatchObject({ page: 1, ordering: "-issued_at" });
  });

  it("filters by status, category and session, through the URL", async () => {
    const user = await openRegistry();

    await pick(user, "Status", "Revoked");
    await pick(user, "Category", "Character certificate");
    await pick(user, "Academic session", CURRENT_SESSION.name);

    await waitFor(() => {
      expect(lastArg(fetchCertificatePage)).toMatchObject({
        status: "revoked",
        category: "character_certificate",
        academicSessionId: CURRENT_SESSION.id,
      });
    });
    expect(urlParam("status")).toBe("revoked");
    expect(urlParam("session")).toBe(CURRENT_SESSION.id);
  });

  it("searches", async () => {
    const user = await openRegistry();

    await user.type(screen.getByRole("textbox", { name: "Search certificates" }), "00042");

    await waitFor(() => {
      expect(lastArg(fetchCertificatePage)).toMatchObject({ search: "00042" });
    });
  });

  it("says when there are none", async () => {
    await openRegistry([]);
    expect(await screen.findByText("No certificates yet")).toBeInTheDocument();
  });

  it("says nothing matches a link's filters", async () => {
    stubRegistry(`${REGISTRY_URL}?status=revoked`);
    await openRegistry([]);

    expect(await screen.findByText("Nothing matches these filters")).toBeInTheDocument();
  });

  it("offers to try again when the list can't be loaded", async () => {
    fetchCertificatePage.mockRejectedValue(new Error("offline"));
    await renderScreen(<RegistryScreen />);

    expect(await screen.findByText("The certificates couldn't be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("a row's actions", () => {
  it.each([
    ["someone who issues", ISSUER, {}, ["Issue duplicate"]],
    ["someone who revokes", REVOKER, {}, ["Revoke"]],
    ["someone who revokes, on a duplicate", REVOKER, { is_duplicate: true }, ["Revoke"]],
  ] as const)("for %s", async (_label, keys, overrides, actions) => {
    asUser([...keys]);
    const user = await openRegistry([issuedCertificate(overrides)]);

    await user.click(screen.getByRole("button", { name: ROW_MENU }));

    const menu = within(await screen.findByRole("menu"));
    expect(menu.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(actions);
  });

  it.each([
    ["a viewer", REGISTRY_VIEWER, {}],
    ["a duplicate, for someone who only issues", ISSUER, { is_duplicate: true }],
    ["a revoked one", [...ISSUER, ...REVOKER], { status: "revoked" }],
  ] as const)("are none for %s", async (_label, keys, overrides) => {
    asUser([...keys]);
    await openRegistry([issuedCertificate(overrides)]);

    expect(screen.queryByRole("button", { name: ROW_MENU })).not.toBeInTheDocument();
  });
});
