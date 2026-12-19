# Proposer reputation

The governor tracks proposer outcomes and adjusts the voting-power threshold
for subsequent proposals. `get_proposer_reputation` returns the on-chain
record; `get_effective_threshold` returns the threshold actually applied by
the governor. New proposers with no history use the flat proposal threshold.
The co-sponsorship registry also checks the effective threshold when a draft
is finalized.

## Scoring and thresholds

Each created proposal increments the proposer's count. Outcomes update the
score using the defaults in `contracts/governor/src/reputation.rs`:

| Outcome | Score change |
| --- | ---: |
| Succeeded | +100 |
| Executed | +50 |
| Defeated | -30 |
| Cancelled | -20 |
| Expired | -60 |

When participation is supplied and is at least 5,000 basis points (50%), the
outcome receives a further +30. Scores are clamped to -1,000 through 1,000.
The contract maps a score to a multiplier using integer arithmetic:

```text
normalized = floor((clamp(score, -1000, 1000) + 1000) * 10000 / 2000)
multiplier_bps = 20000 - floor(normalized * 15000 / 10000)
effective_threshold = floor(flat_threshold * multiplier_bps / 10000)
```

The multiplier ranges from 20,000 bps (2x) to 5,000 bps (0.5x). Until
three proposals are recorded, it cannot fall below 10,000 bps (1x). A new
proposer with no proposals is explicitly assigned the flat threshold.

For example, after at least three proposals, a score of 400 maps to 7,000
normalized bps, then 9,500 multiplier bps. A flat threshold of 1,000 votes
therefore becomes 950 votes. At score zero the formula produces 12,500 bps;
the special no-history case still uses 10,000 bps.

## Decay and configuration

Anyone can call `apply_reputation_decay(proposer)`. It moves the score toward
zero by `floor(10 * elapsed_ledgers / 1000)` and recomputes the multiplier,
without moving the score past zero. Calls that round to zero do nothing. The
record is updated when decay changes the score, so later calls measure from
that ledger.

The defaults are compiled into the governor: there is currently no runtime
setter or on-chain switch to disable reputation. Scoring occurs only at the
implemented lifecycle call sites; it should not be interpreted as an
independent identity or Sybil-resistance system.

## Events and clients

`ReputationUpdated` reports score changes and their reason.
`EffectiveThresholdChanged` is emitted when an outcome changes the effective
threshold. The decay path emits `ReputationUpdated`; consumers should not
assume decay also emits a threshold-change event. The indexer derives its
leaderboard from indexed events, so it can lag on-chain state.

The SDK's `ReputationClient` exposes on-chain and indexed queries. The indexer
serves `GET /reputation/:address`, `/reputation/:address/history`,
`/reputation/:address/threshold-history`, and `/reputation/leaderboard`;
history and leaderboard routes support pagination. See
[`sdk/src/reputation.ts`](../sdk/src/reputation.ts) for client methods.
