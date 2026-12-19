/**
 * Voting rewards scenario:
 * 1. Initialize voting rewards contract with an admin, reward token, and epoch duration
 * 2. Fund the reward pool
 * 3. Start the next epoch
 * 4. Publish a merkle root for the epoch
 * 5. Actors claim their rewards
 * 6. Sweep unclaimed rewards back to the pool
 */

import { Address, Keypair } from "@stellar/stellar-sdk";
import { SimulationHarness } from "../harness";
import { BaseScenario } from "./base";

export class VotingRewardsScenario extends BaseScenario {
  async run(harness: SimulationHarness): Promise<Record<string, unknown>> {
    const admin = Keypair.random().publicKey();
    const rewardToken = Keypair.random().publicKey();
    const funder = Keypair.random().publicKey();
    const voter1 = Keypair.random().publicKey();
    const voter2 = Keypair.random().publicKey();

    // Initialize voting rewards contract
    console.log("Initializing voting rewards contract...");
    await harness.actor(admin).call(async (client) => {
      const contract = new (await import("@stellar/stellar-sdk")).Contract(
        harness.getDeployedContracts().votingRewards,
      );
      return contract.call("initialize", Address.fromString(admin), Address.fromString(rewardToken), 1000);
    });

    // Fund the reward pool
    console.log("Funding reward pool...");
    await harness.actor(funder).call(async (client) => {
      const contract = new (await import("@stellar/stellar-sdk")).Contract(
        harness.getDeployedContracts().votingRewards,
      );
      return contract.call("fund_pool", Address.fromString(funder), 1000000n);
    });

    // Start next epoch
    console.log("Starting next epoch...");
    await harness.actor(admin).call(async (client) => {
      const contract = new (await import("@stellar/stellar-sdk")).Contract(
        harness.getDeployedContracts().votingRewards,
      );
      return contract.call("start_next_epoch");
    });

    // Publish epoch root
    console.log("Publishing epoch root...");
    const merkleRoot = "0x" + "a".repeat(64);
    const totalRewards = 500000n;
    await harness.actor(admin).call(async (client) => {
      const contract = new (await import("@stellar/stellar-sdk")).Contract(
        harness.getDeployedContracts().votingRewards,
      );
      return contract.call("publish_epoch_root", 1n, merkleRoot, totalRewards);
    });

    // Voters claim rewards
    console.log("Voters claiming rewards...");
    const voter1Reward = 250000n;
    const proof1 = ["0x" + "b".repeat(64)];
    await harness.actor(voter1).call(async (client) => {
      const contract = new (await import("@stellar/stellar-sdk")).Contract(
        harness.getDeployedContracts().votingRewards,
      );
      return contract.call("claim", 1n, Address.fromString(voter1), voter1Reward, proof1);
    });

    const voter2Reward = 250000n;
    const proof2 = ["0x" + "c".repeat(64)];
    await harness.actor(voter2).call(async (client) => {
      const contract = new (await import("@stellar/stellar-sdk")).Contract(
        harness.getDeployedContracts().votingRewards,
      );
      return contract.call("claim", 1n, Address.fromString(voter2), voter2Reward, proof2);
    });

    // Advance ledger to exit epoch
    await harness.advanceLedgers(1001);

    // Start next epoch
    await harness.actor(admin).call(async (client) => {
      const contract = new (await import("@stellar/stellar-sdk")).Contract(
        harness.getDeployedContracts().votingRewards,
      );
      return contract.call("start_next_epoch");
    });

    // Sweep unclaimed rewards (there are none since all were claimed)
    console.log("Sweeping unclaimed rewards...");
    await harness.actor(admin).call(async (client) => {
      const contract = new (await import("@stellar/stellar-sdk")).Contract(
        harness.getDeployedContracts().votingRewards,
      );
      return contract.call("sweep_epoch", 1n);
    });

    return {
      admin,
      rewardToken,
      funder,
      voter1,
      voter2,
      epochsCreated: 2,
      rewardsClaimed: 2,
    };
  }
}
