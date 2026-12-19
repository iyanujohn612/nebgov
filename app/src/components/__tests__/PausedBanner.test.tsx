import { fireEvent, render, screen } from "@testing-library/react";
import { PausedBanner } from "../PausedBanner";
import { usePausedState } from "../../hooks/usePausedState";

jest.mock("../../hooks/usePausedState", () => ({ usePausedState: jest.fn() }));
const state = usePausedState as jest.Mock;

describe("PausedBanner", () => {
  it("is hidden while unpaused or status is unknown", () => {
    state.mockReturnValue(false);
    const { rerender } = render(<PausedBanner />);
    expect(screen.queryByRole("status")).toBeNull();
    state.mockReturnValue(null);
    rerender(<PausedBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("links to guardian details and can be dismissed", () => {
    state.mockReturnValue(true);
    render(<PausedBanner />);
    expect(screen.getByRole("link", { name: /guardian details/i })).toHaveAttribute("href", "/guardian");
    fireEvent.click(screen.getByRole("button", { name: /dismiss pause notice/i }));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
