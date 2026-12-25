import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { pick } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithClient } from "@/test-utils";

import { PortalCertificates } from "../portal-certificates";

/** What the portal certificates tests share. Each file mocks `@/services` and `next/navigation`. */

/** The server's 422 on one field (`DomainRuleViolation`). */
export function refusal(field: string, issue: string) {
  return new ApiError({
    code: "domain_rule_violation",
    message: issue,
    status: 422,
    url: "/my-certificates",
    details: [{ field, issue }],
  });
}

const screenUi = () => (
  <>
    <UserLoaded />
    <PortalCertificates />
  </>
);

export async function renderCertificates() {
  await renderForSwitch();
  return userEvent.setup();
}

/** `renderCertificates`, with a `reload` that renders again after the URL's child has changed. */
export async function renderForSwitch() {
  const { rerender } = renderWithClient(screenUi());
  await screen.findByText(USER_LOADED);
  return {
    user: userEvent.setup(),
    reload: () => {
      rerender(screenUi());
    },
  };
}

export async function openRequest() {
  const user = await renderCertificates();
  await user.click(await screen.findByRole("button", { name: "Request certificate" }));
  return { user, dialog: await screen.findByRole("dialog") };
}

/** Picks a certificate once the choices have loaded. */
export async function choose(user: ReturnType<typeof userEvent.setup>, name: string) {
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "Certificate" })).toBeEnabled();
  });
  await pick(user, "Certificate", name);
}
