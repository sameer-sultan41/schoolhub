import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AudienceGate } from "@/components/audience-gate";
import { accessTokenStore } from "@/lib/auth";
import { Services } from "@/services";
import { impersonationToken } from "@/test-fixtures/impersonation";
import { mocked } from "@/test-fixtures/list-screen";
import { buildUser, refetchAll, renderWithClient } from "@/test-utils";

import { TwoStepCard } from "../two-step-card";

jest.mock("next/navigation", () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (domains: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({ auth: ["fetchCurrentUser", "enrollMfa", "confirmMfa", "disableMfa"] }),
);

const OFF = { ...buildUser([]), mfa_enabled: false };
const ON = { ...OFF, mfa_enabled: true };
const RECOVERY_CODE = "AAAA-BBBB-CCCC-DDDD";

const TURN_ON = "Turn on — Two-step sign-in";
const TURN_OFF = "Turn off — Two-step sign-in";

/** The card as `/account` shows it: inside the staff shell's gate, on the shared current user. */
function renderCard() {
  return renderWithClient(
    <AudienceGate audience="staff">
      <TwoStepCard />
    </AudienceGate>,
  );
}

async function turnOnAsFarAsTheCodes() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: TURN_ON }));
  await user.type(screen.getByLabelText(/^your password/i), "current-pass");
  await user.click(screen.getByRole("button", { name: "Set up authenticator" }));
  await user.type(await screen.findByLabelText(/authentication code/i), "123456");
  await user.click(screen.getByRole("button", { name: "Turn on two-step sign-in" }));
  expect(await screen.findByText(RECOVERY_CODE)).toBeInTheDocument();
  return user;
}

async function openTurnOff() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: TURN_OFF }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText(/^your password/i), "current-pass");
  return { user, dialog };
}

describe("TwoStepCard", () => {
  beforeEach(() => {
    mocked(Services.auth.fetchCurrentUser).mockReset().mockResolvedValue(OFF);
    mocked(Services.auth.enrollMfa).mockReset().mockResolvedValue({
      secret: "test-secret-key",
      otpauth_uri: "otpauth://totp/City%20School:user?secret=test-secret-key",
    });
    mocked(Services.auth.confirmMfa)
      .mockReset()
      .mockResolvedValue({
        access_token: "at",
        expires_in: 900,
        user: ON,
        recovery_codes: [RECOVERY_CODE],
      });
    mocked(Services.auth.disableMfa).mockReset().mockResolvedValue(undefined);
  });

  it("offers to turn it off when it is on", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(ON);
    renderCard();

    expect(await screen.findByRole("button", { name: TURN_OFF })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: TURN_ON })).not.toBeInTheDocument();
  });

  it("keeps the recovery codes on screen while the current user reloads as enabled", async () => {
    const { queryClient } = renderCard();
    const user = await turnOnAsFarAsTheCodes();

    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(ON);
    await refetchAll(queryClient);

    expect(screen.getByText(RECOVERY_CODE)).toBeInTheDocument();
    const proceed = screen.getByRole("button", { name: "Continue" });
    expect(proceed).toBeDisabled();
    await user.click(screen.getByLabelText(/saved these codes/i));
    await user.click(proceed);

    const turnOff = await screen.findByRole("button", { name: TURN_OFF });
    expect(turnOff).toHaveFocus();
    expect(screen.queryByText(RECOVERY_CODE)).not.toBeInTheDocument();
  });

  it("asks for the current user again only once the codes are saved", async () => {
    renderCard();
    await screen.findByRole("button", { name: TURN_ON });
    const reads = mocked(Services.auth.fetchCurrentUser).mock.calls.length;
    const user = await turnOnAsFarAsTheCodes();
    expect(Services.auth.fetchCurrentUser).toHaveBeenCalledTimes(reads);

    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(ON);
    await user.click(screen.getByLabelText(/saved these codes/i));
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(Services.auth.fetchCurrentUser).toHaveBeenCalledTimes(reads + 1);
    });
  });

  it("can be left before it is on", async () => {
    renderCard();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: TURN_ON }));

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByRole("button", { name: TURN_ON })).toHaveFocus();
    expect(Services.auth.enrollMfa).not.toHaveBeenCalled();
  });

  it("shows it as on after leaving steps refused because it already was", async () => {
    mocked(Services.auth.enrollMfa).mockRejectedValue(
      new ApiError({ code: "mfa_already_enabled", message: "x", status: 409, url: "/mfa:enroll" }),
    );
    renderCard();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: TURN_ON }));
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(ON);
    await user.type(screen.getByLabelText(/^your password/i), "current-pass");
    await user.click(screen.getByRole("button", { name: "Set up authenticator" }));
    expect(
      await screen.findByText("Two-step sign-in is already on for this account."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByRole("button", { name: TURN_OFF })).toBeInTheDocument();
  });

  it("turns off with the password and a code", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(ON);
    renderCard();
    const { user, dialog } = await openTurnOff();

    await user.type(dialog.getByLabelText(/authentication code/i), "123456");
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(OFF);
    await user.click(dialog.getByRole("button", { name: "Turn off" }));

    expect(await screen.findByRole("button", { name: TURN_ON })).toBeInTheDocument();
    expect(Services.auth.disableMfa).toHaveBeenCalledWith({
      current_password: "current-pass",
      code: "123456",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("sends a recovery code as one", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(ON);
    renderCard();
    const { user, dialog } = await openTurnOff();

    await user.click(dialog.getByRole("button", { name: "Use a recovery code instead" }));
    await user.type(dialog.getByLabelText(/recovery code/i), RECOVERY_CODE);
    await user.click(dialog.getByRole("button", { name: "Turn off" }));

    await waitFor(() => {
      expect(Services.auth.disableMfa).toHaveBeenCalledWith({
        current_password: "current-pass",
        recovery_code: RECOVERY_CODE,
      });
    });
  });

  it("refuses a code that is not six digits before asking the server", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(ON);
    renderCard();
    const { user, dialog } = await openTurnOff();

    await user.type(dialog.getByLabelText(/authentication code/i), "12ab");
    await user.click(dialog.getByRole("button", { name: "Turn off" }));

    expect(await dialog.findByText("Enter the six digits your app shows.")).toBeInTheDocument();
    expect(Services.auth.disableMfa).not.toHaveBeenCalled();
  });

  it("keeps the dialog open, still on, after a wrong code", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(ON);
    mocked(Services.auth.disableMfa).mockRejectedValue(
      new ApiError({ code: "invalid_mfa_code", message: "x", status: 400, url: "/mfa:disable" }),
    );
    renderCard();
    const { user, dialog } = await openTurnOff();

    await user.type(dialog.getByLabelText(/authentication code/i), "111111");
    await user.click(dialog.getByRole("button", { name: "Turn off" }));

    expect(await dialog.findByText(/that code isn't right/i)).toBeInTheDocument();
    expect(dialog.getByLabelText(/^your password/i)).toHaveValue("current-pass");
  });

  it("reads the account again when the server says it was already off", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(ON);
    mocked(Services.auth.disableMfa).mockRejectedValue(
      new ApiError({ code: "mfa_not_enabled", message: "x", status: 409, url: "/mfa:disable" }),
    );
    renderCard();
    const { user, dialog } = await openTurnOff();
    await user.type(dialog.getByLabelText(/authentication code/i), "123456");

    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(OFF);
    await user.click(dialog.getByRole("button", { name: "Turn off" }));

    expect(
      await dialog.findByText("Two-step sign-in is not on for this account."),
    ).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: TURN_ON })).toBeInTheDocument();
  });

  it("says how long a lock lasts", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(ON);
    mocked(Services.auth.disableMfa).mockRejectedValue(
      new ApiError({
        code: "mfa_locked",
        message: "x",
        status: 429,
        url: "/mfa:disable",
        retryAfter: 900,
      }),
    );
    renderCard();
    const { user, dialog } = await openTurnOff();

    await user.type(dialog.getByLabelText(/authentication code/i), "111111");
    await user.click(dialog.getByRole("button", { name: "Turn off" }));

    expect(await dialog.findByText(/try again in 15 minutes/i)).toBeInTheDocument();
  });

  it("is hidden in a support session, where the API refuses it", async () => {
    accessTokenStore.set(impersonationToken(), 1800);
    try {
      renderWithClient(
        <AudienceGate audience="staff">
          <p>the page</p>
          <TwoStepCard />
        </AudienceGate>,
      );

      expect(await screen.findByText("the page")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: TURN_ON })).not.toBeInTheDocument();
    } finally {
      accessTokenStore.clear();
    }
  });
});
