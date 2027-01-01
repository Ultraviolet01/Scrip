# Scrip

**Pay your team and suppliers without showing the world.** Add people and bills, set limits, and an agent pays them privately on BNB Chain through AnomaPay, once or on repeat.

An entry for the BNB Chain Privacy Hackathon, AnomaPay track. The full plan is in [docs/PLAN.md](docs/PLAN.md).

## Status

Early. Three parts exist: the decision core, which works out what is due and whether to pay it; the contract that limits how much money the agent can reach; and the client that sends payments through AnomaPay. **No real payment has been sent yet**, and nothing is deployed.

| Part | State |
| --- | --- |
| Schedules, limits, scam checks, double-payment guard (`core/`) | Built and tested |
| Allowance contract (`contracts/`) | Built and tested, not deployed, not audited |
| AnomaPay client (`anoma/`) | Built and tested against a local stand-in. Not yet tried with the real service, which needs access from Heliax |
| Agent, dashboard | Not started |

## Try it

You need Node.js 22.18 or newer.

1. `npm install`
2. `npm run demo` prints a month of decisions on made-up data: weekly pay, a failed payment retried safely, a lookalike payee held back, and a shortfall seen 13 days ahead.
3. `npm test` runs all the tests. The first run downloads the Solidity compiler. One test simulates 2,000 runs on an unreliable network and checks that no payment is ever made twice.
4. `npm run test:fork -w contracts` tries the contract on a local copy of BNB mainnet with the real USDC and USDT. It sends nothing to the network.
5. `npm run test:live -w anoma` checks the client against AnomaPay's real contracts on BNB mainnet. It only reads.

## The allowance contract

[`Allowance.sol`](contracts/src/Allowance.sol) holds the company's money. The agent draws from it and pays people privately from its own balance.

- The agent can draw at most the owner's limit in any window of 1 hour to 31 days, and only to itself. The window rolls: there is no reset moment at which it could take double.
- The owner can pause, replace the agent, set an end date, and withdraw at any time. Nobody can change the code.
- **What it does not do:** check who gets paid. That would make payments public. If the agent's key is stolen, the thief can take what was already drawn, plus up to the limit per window until the owner pauses or the limit ends.

## The AnomaPay client

`anoma/` uses AnomaPay's SDK to read the private balance, build and sign transfers, and make deposits. AnomaPay's SDK no longer includes the code that talks to its servers, so that part is ours.

- One transfer can pay many people. It pays all of them or none.
- A transfer is written down before it is sent. If the answer is lost, the payment counts as sent until BNB Chain shows otherwise, and a retry spends one of the same private notes, so only one attempt can go through.
- "Paid" comes from the chain, not from AnomaPay's server. The contract addresses are fixed in the code, so the server cannot redirect payments.
- **Unproven:** the exact message format the real server expects. The tests use a local stand-in that does the real signing and encryption but does not create zero-knowledge proofs.

## Reused from Keel

Scrip is a new product by the author of [Keel](https://github.com/Ultraviolet01/keel), an AI treasury agent on NEAR. `core/src/steer.ts` (spotting invoice text that tries to influence the checker) is ported from it. The pay, ask or refuse approach, the 25% jump rule and month-end dates follow its ideas and are written anew. Weekly schedules, one-time approval, lookalike names in plain code and the private double-payment guard are new.

Parts of this project are written with an AI coding agent (Claude Code).
