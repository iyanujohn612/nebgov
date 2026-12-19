import { GovernorClient } from "../governor";

const mockSimulation = jest.fn();
const mockCall = jest.fn();
jest.mock("@stellar/stellar-sdk", () => {
  const actual = jest.requireActual("@stellar/stellar-sdk");
  return {
    ...actual,
    Contract: jest.fn().mockImplementation(() => ({ call: mockCall })),
    TransactionBuilder: jest.fn().mockImplementation(() => ({
      addOperation() { return this; }, setTimeout() { return this; }, build() { return {}; },
    })),
    SorobanRpc: { ...actual.SorobanRpc, Server: jest.fn().mockImplementation(() => ({
      getAccount: jest.fn().mockResolvedValue({}), simulateTransaction: mockSimulation,
    })) },
  };
});

describe("GovernorClient.isPaused", () => {
  it("simulates the governor pause flag", async () => {
    const { xdr } = jest.requireActual("@stellar/stellar-sdk");
    mockSimulation.mockResolvedValue({ result: { retval: xdr.ScVal.scvBool(true) } });
    const client = new GovernorClient({ governorAddress: "contract", votesAddress: "votes", timelockAddress: "time", network: "testnet" });
    await expect(client.isPaused()).resolves.toBe(true);
    expect(mockCall).toHaveBeenCalledWith("is_paused");
  });
});
