# Scrip

**Pay your team and suppliers without showing the world.** Add people and bills, set limits, and an agent pays them privately on BNB Chain through AnomaPay, once or on repeat.

An entry for the BNB Chain Privacy Hackathon, AnomaPay track. The full plan is in [docs/PLAN.md](docs/PLAN.md).

## Status

Early. What exists is the decision core: it works out what is due and whether to pay it. **It does not send payments yet**, and nothing here has touched a live network.

| Part | State |
| --- | --- |
| Schedules, limits, scam checks, double-payment guard (`core/`) | Built and tested |
| Allowance contract, AnomaPay client, agent, dashboard | Not started |

## Try it

You need Node.js 22.18 or newer.

1. `npm install`
2. `npm run demo` prints a month of decisions on made-up data: weekly pay, a failed payment retried safely, a lookalike payee held back, and a shortfall seen 13 days ahead.
3. `npm test` runs the tests. One simulates 2,000 runs on an unreliable network and checks that no payment is ever made twice.

## Reused from Keel

Scrip is a new product by the author of [Keel](https://github.com/Ultraviolet01/keel), an AI treasury agent on NEAR. `core/src/steer.ts` (spotting invoice text that tries to influence the checker) is ported from it. The pay, ask or refuse approach, the 25% jump rule and month-end dates follow its ideas and are written anew. Weekly schedules, one-time approval, lookalike names in plain code and the private double-payment guard are new.

Parts of this project are written with an AI coding agent (Claude Code).
