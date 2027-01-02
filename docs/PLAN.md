# Scrip: build plan

> **Pay your team and suppliers without showing the world.** Add people and bills, set limits, and an AI agent pays them privately on BNB Chain, once or on repeat.

BNB Chain Privacy Hackathon, AnomaPay track. Submissions close **15 January 2027, 23:59 UTC**. Target network: BNB mainnet (AnomaPay records no BNB testnet deployment).

## The one flow that must work for real

1. The owner adds a payee (name and AnomaPay Pay Address).
2. The owner adds a payment: once, or repeating.
3. The agent checks it when it is due.
4. The agent pays it privately through AnomaPay on BNB mainnet.
5. The payee sees the money, and the owner sees a private record of it.
6. For a repeating payment, the next one happens without the owner doing anything.

Anything that does not serve this flow waits.

## Recurring payments

| Setting | Choices |
| --- | --- |
| Repeats | Weekly, every 2 weeks, monthly, yearly |
| Starts | First payment date |
| Ends | Never, on a date, or after a number of payments |
| Amount | Fixed, in USDC or USDT |

Rules:

- **Approve once.** The owner approves the schedule (payee, amount, repeat, end). Payments inside it then run alone. Changing the payee's address, the amount or the repeat needs a new approval.
- **Month ends.** A payment set for the 31st is paid on the last day of shorter months, and goes back to the 31st afterwards.
- **Paid once per period.** Each payment has a reference such as `rent:2027-02` or `ada:2027-01-15`.
- **Missed runs.** If the agent was down, one payment up to 7 days late is paid. Anything older, or more than one missed payment, goes to the owner. It never pays a backlog on its own.
- **Not enough money.** The agent warns the owner before payday, using a 14-day forecast. It never part-pays.
- **Pause, skip next, cancel.** Available on every schedule and applied before the next payment is sent.
- **Payday in one go.** Payments due together in the same token can go in one private transaction. It is all or nothing, so one failure pays nobody and is retried.

### No double payments, without a public record

Keel stopped double payments by recording each paid bill on chain. That would leak Scrip's payments, so Scrip uses AnomaPay's own notes:

1. Before sending, save the payment reference together with the exact private notes it will spend.
2. Send it.
3. After a crash or timeout, retry with the **same notes**, never fresh ones.

AnomaPay's contract refuses a note that was already spent (`PreExistingNullifier`), so at most one attempt can go through. Checked offline with SDK 2.0.1: the same note always gives the same nullifier. Still to be proven on mainnet.

### Regular payments can still leak a pattern

- Release money to the agent in round amounts, ahead of payday, never the exact payroll total on the day.
- Spread sending over a window rather than the same minute every month.
- Tell payees that withdrawing the exact amount straight away can link the payment to them.

## How it fits together

```
Owner's wallet
   | funds, sets limits
   v
Allowance contract (BNB, public)  --capped release-->  Agent's wallet
                                                            | deposit (public)
                                                            v
                                               Agent's private AnomaPay balance
                                                            | private transfers
                                                            v
                                                    Payees' Pay Addresses
```

| Part | What it does |
| --- | --- |
| `contracts/` | Allowance contract: holds the money, releases at most a set amount in any rolling window to the agent, with an optional end date. The owner can pause and withdraw at any time |
| `core/` | Schedules, decisions and scam checks. No network access, so every rule is testable |
| `agent/` | Finds what is due, checks it, pays it, retries safely |
| `anoma/` | Our client for AnomaPay's backend and indexer; SDK v2 ships none |
| `web/` | Dashboard: payees, payments, approvals, history |

## What is private, and what is not

| Who | Sees |
| --- | --- |
| The public | The company's funding, the releases, and the agent's deposits. **Not** who was paid or how much each got |
| AnomaPay's proving service | Sender, receiver, token and amount, temporarily. It cannot spend the money |
| AnomaPay's indexer | The key that finds incoming notes; it cannot spend or decrypt amounts |
| The BNB Chain node we ask | Which private notes we check, so it can link those payments to us. Not who was paid or how much. A company can use its own node |
| Scrip's server | Payees, schedules and the agent's key: it has to pay while the owner is offline. Stored encrypted |
| Whoever hosts that server, such as Cloudflare | Stores only encrypted records, but the key is there too while Scrip runs, so a dishonest host could read them. The allowance limits what a stolen key can take |
| Telegram, if the owner turns on alerts | That the company uses Scrip, and when it needs its owner. No names, amounts or reasons for payments |
| Claude, the AI that can read photos of invoices | Nothing, unless the owner turns it on and sends that one invoice. All checks are plain code, and invoices with text are read in the browser |

**If the agent's key is stolen:** the thief can take what was already released plus any further releases until the owner pauses. The rest of the treasury stays in the contract. This is weaker than Keel, whose contract checked every payee, and the README must say so.

The agent must not run on public GitHub Actions as Keel's does: its logs are public and would reveal the payments.

## Reused from Keel

Scrip is a new product. The README will list what came from [Keel](https://github.com/Ultraviolet01/keel): decision rules, repeat-bill dates, steering and lookalike checks, invoice reading and dashboard styling. The contract, private payments, weekly schedules and retry design are new.

## Schedule

| Dates | Work | Needs Heliax? |
| --- | --- | --- |
| 31 Dec to 2 Jan | Request access. Schedules and decision rules, with tests | No |
| 3 to 5 Jan | Allowance contract with tests. AnomaPay client | Only to test the client |
| **5 Jan** | **Decision: is there access?** | |
| 6 to 8 Jan | First real private payment on mainnet, a few dollars. Then a repeat of it | Yes |
| 9 to 11 Jan | Hosting: the setup was built and tried locally on 1 Jan ([HOSTING.md](HOSTING.md)), and the website and demo went online on 2 Jan; the owner chose Cloudflare Workers for the private part, which was built and tried locally on 2 Jan and needs their OK to go online | No |
| 12 to 13 Jan | The failure tests again, on the real service (built and passed on 1 Jan against the local stand-in: crash mid-payment, late runs, outages, low balance). Fixes | Yes |
| 14 Jan | Video, X post, README, submit | No |
| 15 Jan | Spare day | |

**If there is no access by 5 January:** Scrip still schedules and checks everything, but the owner completes each payment in AnomaPay's own app. Repeating payments become a reminder with one tap to pay. How well that app can be handed a prepared payment is not yet known.

To show a repeat in the demo without waiting a week, the video uses a schedule started early enough to have real payments on it. The first one must go out by **8 January** for a weekly repeat to land by the 15th.

## Not known yet

- Whether Heliax gives access, and any limits on it
- AnomaPay's fees on BNB, which decide how small a payment makes sense
- Whether the request format our client must send matches the older SDK's; v2 changed it
- Whether one project may enter several tracks, and the rules on reusing earlier work

## Standing rule

No mainnet deployment, transaction or spending without the owner's explicit OK each time.
