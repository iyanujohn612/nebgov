import { renderHook, waitFor } from "@testing-library/react";
import { usePausedState } from "../usePausedState";

const mockIsPaused = jest.fn();
jest.mock("@nebgov/sdk", () => ({
  GovernorClient: jest.fn().mockImplementation(() => ({ isPaused: mockIsPaused })),
}));
jest.mock("../../lib/wallet-context", () => ({ useWallet: () => ({ publicKey: "GTEST" }) }));

describe("usePausedState", () => {
  beforeEach(() => mockIsPaused.mockReset());

  it("loads the governor pause state", async () => {
    mockIsPaused.mockResolvedValue(true);
    const { result } = renderHook(() => usePausedState());
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("does not claim an unavailable state is unpaused", async () => {
    mockIsPaused.mockRejectedValue(new Error("RPC offline"));
    const { result } = renderHook(() => usePausedState());
    await waitFor(() => expect(mockIsPaused).toHaveBeenCalled());
    expect(result.current).toBeNull();
  });
});
