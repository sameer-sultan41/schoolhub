import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { asUser, LIBRARIAN_KEYS } from "@/features/library/__tests__/library-test-support";
import { queryKeys } from "@/lib/query-client";
import { Services, type LibrarySettingsRecord } from "@/services";
import {
  FINE_HEAD_ID,
  fieldError,
  librarySettings,
  OLD_HEAD_ID,
  serverError,
} from "@/services/modules/library/__tests__/library-fixtures";
import {
  LIBRARY_SETTINGS_ID,
  LIBRARY_SETTINGS_RESOURCE,
} from "@/services/modules/library/settings/library-settings-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { renderWithClient, renderWithProviders, setUrl } from "@/test-utils";

import { LibrarySettingsForm } from "../library-settings-form";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => {
  const mocks = jest.requireActual<{ libraryServicesMock: () => unknown }>(
    "@/features/library/__tests__/library-services-mock",
  );
  return mocks.libraryServicesMock();
});

const settings = Services.librarySettings;
const NO_HEAD_WARNING = /can't be sent to Fees & Finance until you choose a fee head/;
const UNAVAILABLE_WARNING = /The saved fee head is no longer available/;
const NO_HEADS_HINT = "No active fee head in the fine category is available.";
const LATE_HEAD = { id: OLD_HEAD_ID, code: "LATE", name: "Late returns" };
const rate = () => screen.getByLabelText("Fine per day");
const feeHead = () => screen.getByRole("combobox", { name: "Fee head for fines" });
const graceDays = () => screen.getByLabelText("Grace period (days)");
const saveButton = () => screen.getByRole("button", { name: "Save" });

/** Renders the form once the settings and the viewer's permissions have both loaded. */
async function renderForm() {
  renderWithProviders(<LibrarySettingsForm />);
  await screen.findByRole("button", { name: "Save" });
  return userEvent.setup();
}

/** Opens the form on a cached copy of the settings; `answerRefetch` then settles its refetch. */
async function renderCachedForm(cached: LibrarySettingsRecord) {
  let answerRefetch: (fresh: LibrarySettingsRecord) => void = () => undefined;
  mocked(settings.fetchSettings).mockReturnValueOnce(
    new Promise((resolve) => {
      answerRefetch = resolve;
    }),
  );
  const { queryClient, rerender } = renderWithClient(<p>Another screen</p>);
  queryClient.setQueryData(
    queryKeys.detail(LIBRARY_QUERY_MODULE, LIBRARY_SETTINGS_RESOURCE, LIBRARY_SETTINGS_ID),
    cached,
  );
  rerender(<LibrarySettingsForm />);
  await screen.findByRole("button", { name: "Save" });
  return { user: userEvent.setup(), answerRefetch };
}

describe("library settings form", () => {
  beforeEach(() => {
    setUrl("/library/settings");
    asUser(...LIBRARIAN_KEYS);
    mocked(settings.fetchSettings).mockResolvedValue(librarySettings());
  });

  it("test settings warns when a rate is set without a fee head", async () => {
    const saved = librarySettings({ overdue_rate_per_day: "5.00" });
    mocked(settings.updateSettings).mockResolvedValue(saved);
    const user = await renderForm();
    expect(screen.queryByText(NO_HEAD_WARNING)).not.toBeInTheDocument();

    await user.clear(rate());
    await user.type(rate(), "5.00");
    expect(await screen.findByText(NO_HEAD_WARNING)).toBeInTheDocument();

    // A warning only: the save still goes out, as the text that was typed.
    await user.click(saveButton());
    await waitFor(() => {
      expect(settings.updateSettings).toHaveBeenCalledWith({ overdue_rate_per_day: "5.00" });
    });
  });

  it("test librarian can choose a fine fee head", async () => {
    const saved = librarySettings({ fine_fee_head_id: FINE_HEAD_ID });
    mocked(settings.fetchSettings)
      .mockResolvedValueOnce(librarySettings())
      .mockResolvedValue(saved);
    mocked(settings.updateSettings).mockResolvedValue(saved);
    const user = await renderForm();

    await pick(user, "Fee head for fines", "Library fines (LIBFINE)");
    await user.click(saveButton());

    await waitFor(() => {
      expect(settings.updateSettings).toHaveBeenCalledWith({ fine_fee_head_id: FINE_HEAD_ID });
    });
    await waitFor(() => {
      expect(saveButton()).toBeDisabled();
    });
    expect(feeHead()).toHaveTextContent("Library fines (LIBFINE)");
  });

  it("shows a stored fee head that is no longer offered, and saves around it", async () => {
    const stored = librarySettings({ fine_fee_head_id: OLD_HEAD_ID, overdue_rate_per_day: "5.00" });
    mocked(settings.fetchSettings).mockResolvedValue(stored);
    mocked(settings.updateSettings).mockResolvedValue({ ...stored, grace_days: 2 });
    const user = await renderForm();

    expect(feeHead()).toHaveTextContent("Current fee head (unavailable)");
    expect(screen.getByText(UNAVAILABLE_WARNING)).toBeInTheDocument();
    expect(screen.queryByText(NO_HEAD_WARNING)).not.toBeInTheDocument();

    await user.clear(graceDays());
    await user.type(graceDays(), "2");
    await user.click(saveButton());
    await waitFor(() => {
      expect(settings.updateSettings).toHaveBeenCalledWith({ grace_days: 2 });
    });
  });

  it("shows a refetch's new fee head and rate in place of the cached copy", async () => {
    mocked(settings.updateSettings).mockResolvedValue(
      librarySettings({ fine_fee_head_id: OLD_HEAD_ID, fine_fee_head_options: [LATE_HEAD] }),
    );
    const { user, answerRefetch } = await renderCachedForm(
      librarySettings({ fine_fee_head_options: [] }),
    );
    expect(rate()).toHaveValue("0.00");

    answerRefetch(
      librarySettings({ overdue_rate_per_day: "7.50", fine_fee_head_options: [LATE_HEAD] }),
    );
    await waitFor(() => {
      expect(rate()).toHaveValue("7.50");
    });
    expect(saveButton()).toBeDisabled();

    await pick(user, "Fee head for fines", "Late returns (LATE)");
    await user.click(saveButton());
    await waitFor(() => {
      expect(settings.updateSettings).toHaveBeenCalledWith({ fine_fee_head_id: LATE_HEAD.id });
    });
  });

  it("keeps an unsaved edit through a refetch, and saves only that edit", async () => {
    mocked(settings.updateSettings).mockResolvedValue(librarySettings({ grace_days: 3 }));
    const { user, answerRefetch } = await renderCachedForm(
      librarySettings({ fine_fee_head_options: [] }),
    );
    expect(screen.getByText(NO_HEADS_HINT)).toBeInTheDocument();
    await user.clear(graceDays());
    await user.type(graceDays(), "3");

    answerRefetch(
      librarySettings({
        overdue_rate_per_day: "7.50",
        grace_days: 1,
        fine_fee_head_options: [LATE_HEAD],
      }),
    );
    // The choices are live, so the hint goes once the refetch has reached the form.
    await waitFor(() => {
      expect(screen.queryByText(NO_HEADS_HINT)).not.toBeInTheDocument();
    });
    expect(graceDays()).toHaveValue("3");

    await user.click(saveButton());
    await waitFor(() => {
      expect(settings.updateSettings).toHaveBeenCalledWith({ grace_days: 3 });
    });
  });

  it("is read-only without the update key", async () => {
    asUser("library.settings.view");
    renderWithProviders(<LibrarySettingsForm />);

    expect(
      await screen.findByText("You can view these settings but not change them."),
    ).toBeInTheDocument();
    for (const input of screen.getAllByRole("textbox")) expect(input).toBeDisabled();
    expect(feeHead()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("puts a server error on its field and keeps the typed value", async () => {
    const issue = "Choose an active fee head in the fine category.";
    mocked(settings.updateSettings).mockRejectedValue(fieldError("fine_fee_head_id", issue));
    const user = await renderForm();

    await pick(user, "Fee head for fines", "Library fines (LIBFINE)");
    await user.click(saveButton());

    await waitFor(() => {
      expect(feeHead()).toHaveAccessibleDescription(issue);
    });
    expect(feeHead()).toHaveTextContent("Library fines (LIBFINE)");
    expect(saveButton()).toBeEnabled();
  });

  it("refuses a value outside the server's bounds before sending", async () => {
    const user = await renderForm();
    const books = screen.getByLabelText("Books per student");

    await user.clear(books);
    await user.type(books, "101");
    await user.click(saveButton());

    expect(await screen.findByText("Enter a whole number from 1 to 100.")).toBeInTheDocument();
    expect(settings.updateSettings).not.toHaveBeenCalled();
  });

  it("sends one request for a double click", async () => {
    mocked(settings.updateSettings).mockReturnValue(new Promise(() => undefined));
    const user = await renderForm();

    await user.clear(rate());
    await user.type(rate(), "2");
    await user.dblClick(saveButton());

    await waitFor(() => {
      expect(screen.getByText("Saving").closest("button")).toBeDisabled();
    });
    expect(settings.updateSettings).toHaveBeenCalledTimes(1);
  });

  /** Saves a rate of 5, still unanswered; `answerSave` settles it with the saved settings. */
  async function startSave() {
    let answerSave: () => void = () => undefined;
    const saved = librarySettings({ overdue_rate_per_day: "5.00" });
    mocked(settings.updateSettings).mockReturnValueOnce(
      new Promise((resolve) => {
        answerSave = () => {
          mocked(settings.fetchSettings).mockResolvedValue(saved);
          resolve(saved);
        };
      }),
    );
    const user = await renderForm();
    await user.clear(rate());
    await user.type(rate(), "5");
    await user.click(saveButton());
    await screen.findByText("Saving");
    return { user, answerSave };
  }

  it("keeps what is typed during a save, with the focus, and saves it next", async () => {
    const { user, answerSave } = await startSave();
    await user.clear(graceDays());
    await user.type(graceDays(), "3");

    answerSave();

    await waitFor(() => {
      expect(rate()).toHaveValue("5.00");
    });
    expect(graceDays()).toHaveValue("3");
    expect(graceDays()).toHaveFocus();
    expect(toast.success).toHaveBeenCalledWith(
      "Library settings saved. The changes you made during the save are not saved yet.",
    );
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });

    mocked(settings.updateSettings).mockResolvedValue(
      librarySettings({ overdue_rate_per_day: "5.00", grace_days: 3 }),
    );
    await user.click(saveButton());
    await waitFor(() => {
      expect(settings.updateSettings).toHaveBeenLastCalledWith({ grace_days: 3 });
    });
  });

  it("keeps a saved field typed back to its old value during the save", async () => {
    const { user, answerSave } = await startSave();
    await user.clear(rate());
    await user.type(rate(), "0.00");

    answerSave();

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });
    expect(rate()).toHaveValue("0.00");
  });

  it("shows a loading state, then the reason and a retry when the read fails", async () => {
    let fail: (error: unknown) => void = () => undefined;
    mocked(settings.fetchSettings).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    renderWithProviders(<LibrarySettingsForm />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");

    fail(serverError());
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText(/Something went wrong on our side/)).toBeInTheDocument();
    await userEvent.setup().click(retry);
    expect(await screen.findByLabelText("Fine per day")).toBeInTheDocument();
  });
});
