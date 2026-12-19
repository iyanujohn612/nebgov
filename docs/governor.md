# Governor contract

The governor coordinates proposals, snapshot voting and timelocked execution.
Its implementation and complete callable signatures are in
[`contracts/governor/src/lib.rs`](../contracts/governor/src/lib.rs); settings
are explained in [parameter-guide.md](./parameter-guide.md).

## Proposal lifecycle

```mermaid
stateDiagram-v2
    [*] --> Pending: propose
    Pending --> Active: start ledger
    Active --> Defeated: no quorum or majority
    Active --> Succeeded: quorum and majority
    Succeeded --> Queued: queue
    Succeeded --> Expired: grace period expires
    Queued --> Executed: execute after timelock
    Pending --> Cancelled: authorized cancellation
    Active --> Cancelled: authorized cancellation
    Queued --> Cancelled: authorized queued cancellation
```

`state(proposal_id)` gives precedence to stored cancellation, execution and
queue flags. Voting is active through the end ledger. Afterward, quorum counts
for and abstain votes, and for votes must exceed against votes.

## Entry-point guide

| Entry points | Purpose and access |
| --- | --- |
| `propose` | An authorized proposer creates a proposal subject to its effective threshold and limits. |
| `propose_via_registry` | The configured co-sponsorship registry creates a proposal on behalf of the proposer. |
| `cast_vote`, `cast_vote_with_reason`, `vote` | Authorized voters cast votes during the applicable voting window. |
| `commit_vote`, `reveal_vote` | Authorized voters participate in commit/reveal proposals; see [commit-reveal.md](./commit-reveal.md). |
| `queue`, `execute`, `execute_batch` | Queue successful proposals and execute queued actions through the timelock once eligible. |
| `cancel`, `cancel_by_governance`, `cancel_queued` | Cancellation paths have distinct proposer, governance and guardian authorization rules. |
| `state`, `quorum`, `get_proposal`, `get_receipt` | Read proposal state, quorum, proposal data and voting receipts. |
| `pause`, `unpause`, `set_pauser` | Control or update the configured pauser; pause guards apply to protected operations. |
| `upgrade`, `migrate` | Authorized governance upgrades WASM and performs migration. |

Simple, Extended and Quadratic vote types and Single or weighted MultiToken
strategies are configured by the governor. MultiToken sums snapshot power
weighted in basis points. Quorum can use dynamic oracle configuration; see
the [parameter guide](./parameter-guide.md). [reputation.md](./reputation.md)
explains the proposer threshold.

For example, call `get_proposal(id)` and `state(id)` before showing actions,
then call `queue(id)` after it succeeds and `execute(id)` when the timelock
allows execution. Handle typed errors and authorization failures; the complete
error codes are in [`error.rs`](../contracts/governor/src/error.rs) and event
topics and payloads in [`events.rs`](../contracts/governor/src/events.rs).
