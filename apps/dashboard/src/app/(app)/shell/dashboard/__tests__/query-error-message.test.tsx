import { screen } from "@testing-library/react";
import { ApiError } from "@schoolhub/api-client";
import en from "../../../../../../messages/en.json";
import { renderWithProviders } from "@/test-utils";
import { QueryErrorMessage } from "../query-error-message";
import { fieldRefusal, SERVER_ERROR_TEXT, serverError } from "./dashboard-test-support";

describe("QueryErrorMessage", () => {
  it("shows the page's own sentence for a code it knows", () => {
    renderWithProviders(<QueryErrorMessage error={serverError()} />);

    expect(screen.getByText(SERVER_ERROR_TEXT)).toBeInTheDocument();
  });

  it("shows the API's sentence for a code it does not know", () => {
    const error = new ApiError({
      code: "a_newer_code",
      message: "The school is moving house.",
      status: 409,
      url: "https://api.test.invalid/api/v1/any",
    });
    renderWithProviders(<QueryErrorMessage error={error} />);

    expect(screen.getByText("The school is moving house.")).toBeInTheDocument();
  });

  it("shows the reason given for a field, never a request to correct one", () => {
    const issue = "Enter a valid date.";
    renderWithProviders(
      <QueryErrorMessage error={fieldRefusal("validation_error", 400, "date", issue)} />,
    );

    expect(screen.getByText(issue)).toBeInTheDocument();
    expect(screen.queryByText(en.errors.validation_error)).not.toBeInTheDocument();
  });

  it("shows a general sentence, not a stack's text, for an error of the page's own", () => {
    renderWithProviders(<QueryErrorMessage error={new TypeError("x is undefined")} />);

    expect(screen.getByText(en.errors.pageErrorTitle)).toBeInTheDocument();
  });
});
