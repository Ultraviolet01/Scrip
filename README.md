# Scrip

**Pay your team and suppliers without showing the world.** Add people and bills, set limits, and an agent pays them privately on BNB Chain through AnomaPay, once or on repeat.

An entry for the BNB Chain Privacy Hackathon, AnomaPay track. The full plan is in [docs/PLAN.md](docs/PLAN.md).

## Status

Early. The agent, its rules, the contract that limits it and the AnomaPay client all exist and run from a terminal. There is no dashboard yet. **No real payment has been sent yet**, and nothing is deployed.

| Part | State |
| --- | --- |
| Schedules, limits, scam checks, double-payment guard (`core/`) | Built and tested |
| Allowance contract (`contracts/`) | Built and tested, not deployed, not audited |
| AnomaPay client (`anoma/`) | Built and tested against a local stand-in. Not yet tried with the real service, which needs access from Heliax |
| Agent (`agent/`) | Built and tested. Its BNB side is tested on a local copy of mainnet; its AnomaPay side only on the local stand-in |
| Dashboard, invoice reading by AI | Not started |

## Try it

You need Node.js 22.18 or newer.

1. `npm install`
2. `npm run demo` prints a month of decisions on made-up data: weekly pay, a failed payment retried safely, a lookalike payee held back, and a shortfall seen 13 days ahead.
3. `npm test` runs all the tests. The first run downloads the Solidity compiler. One test simulates 2,000 runs on an unreliable network and checks that no payment is ever made twice.
4. `npm run test:fork -w contracts` tries the contract on a local copy of BNB mainnet with the real USDC and USDT. It sends nothing to the network.
5. `npm run test:live -w anoma` checks the client against AnomaPay's real contracts on BNB mainnet. It only reads.
6. `npm run test:fork -w agent` has the agent draw from the contract and deposit through the real Permit2, on a local copy of BNB mainnet.
7. `npm run agent -- help` lists the agent's commands.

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

## The agent

Each round, the agent checks what became of earlier payments, decides what is due, pays it, and moves money into the private balance for the coming days. It can be stopped or crash at any point and carry on.

- **Nothing is sent without `--live`.** Without it, `run` only shows what it would do. Limits start at zero, so it pays nothing alone until you set them.
- You approve a repeating payment once. A new amount or address needs a new approval. Pause, skip, block and cancel work until the moment of sending.
- Money is moved in round amounts, ahead of time, and payments go out at a different hidden time each day, so payroll totals and paydays do not show on chain.
- It warns you when money will run out in the next 14 days, or when the allowance is too small.
- All its keys come from one secret, and its records are encrypted with it. Keep a backup of the secret. **Never restore an old copy of the records:** it would not know about later payments and could pay them again.
- The decisions are plain rules, tested one by one. No AI model decides whether money moves.

## Reused from Keel

Scrip is a new product by the author of [Keel](https://github.com/Ultraviolet01/keel), an AI treasury agent on NEAR. `core/src/steer.ts` (spotting invoice text that tries to influence the checker) is ported from it. The pay, ask or refuse approach, the 25% jump rule and month-end dates follow its ideas and are written anew. Weekly schedules, one-time approval, lookalike names in plain code and the private double-payment guard are new.

Parts of this project are written with an AI coding agent (Claude Code).
