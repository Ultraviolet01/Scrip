# Scrip

**Pay your team and suppliers without showing the world.** Add people and bills, set limits, and an agent pays them privately on BNB Chain through AnomaPay, once or on repeat.

**[Website](https://usescrip.vercel.app)** · **[Try the demo](https://usescrip.vercel.app/demo)**, which runs in your browser with made-up people and money.

An entry for the BNB Chain Privacy Hackathon, AnomaPay track. The full plan is in [docs/PLAN.md](docs/PLAN.md).

## Status

Early. The agent, its rules, the contract that limits it, the AnomaPay client and the dashboard all exist. **No real payment has been sent yet.** The website and demo are online; the contract and the agent are not deployed.

| Part | State |
| --- | --- |
| Schedules, limits, scam checks, double-payment guard (`core/`) | Built and tested |
| Allowance contract (`contracts/`) | Built and tested, not deployed, not audited |
| AnomaPay client (`anoma/`) | Built and tested against a local stand-in. Not yet tried with the real service, which needs access from Heliax |
| Agent (`agent/`) | Built and tested. Its BNB side is tested on a local copy of mainnet; its AnomaPay side only on the local stand-in |
| Website, dashboard and in-browser demo (`web/`) | Built and tested. The website and demo are [online](https://usescrip.vercel.app). Your own dashboard is not hosted yet |
| Your own Scrip on Cloudflare Workers (`cloud/`) | Built and tested in Cloudflare's runtime on a local computer, with power cuts in the middle of payments. Not online yet ([steps](docs/HOSTING.md)) |
| Alerts on your phone, through Telegram | Built, checked against Telegram's documentation and tested against a local stand-in. Not yet tried with a real bot |
| Invoice reading in the browser | Built and tested |
| Invoice reading by Claude, for photos and scans (optional) | Built and tested against a local stand-in. Not yet tried with the real service |

## Try it

You need Node.js 22.18 or newer.

1. `npm install`
2. `npm run demo` prints a month of decisions on made-up data: weekly pay, a failed payment retried safely, a lookalike payee held back, and a shortfall seen 13 days ahead.
3. `npm test` runs all the tests. The first run downloads the Solidity compiler. One test simulates 2,000 runs on an unreliable network and checks that no payment is ever made twice. Another runs the agent as a real program and kills it without warning at every step of a payday, more than 60 in all, then checks that everyone was paid exactly once.
4. `npm run test:fork -w contracts` tries the contract on a local copy of BNB mainnet with the real USDC and USDT. It sends nothing to the network.
5. `npm run test:live -w anoma` checks the client against AnomaPay's real contracts on BNB mainnet. It only reads.
6. `npm run test:fork -w agent` has the agent draw from the contract and deposit through the real Permit2, on a local copy of BNB mainnet. `npm run test:fork -w web` does the same for the owner's controls in the dashboard.
7. `npm run agent -- help` lists the agent's commands.

To see the dashboard with made-up people and money, run `npm run dev -w web` and open `/demo`. It needs no keys and sends nothing anywhere.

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
- Money is moved in round amounts while there is enough, ahead of time, and payments go out at a different hidden time each day, so payroll totals and paydays do not show on chain.
- It warns you when money will run out in the next 14 days, or when the allowance is too small.
- All its keys come from one secret, and its records are encrypted with it. Keep a backup of the secret. **Do not restore an old copy of the records:** it does not know about later payments. If it happens anyway, the agent notices that private money was spent without a record of it, pauses everything and tells you before it pays anything again.
- The decisions are plain rules, tested one by one. No AI model decides whether money moves.

## The dashboard

`web/` has the website (`/`), a demo that runs the real rules in your browser on made-up data (`/demo`), and the dashboard for your own agent (`/app`).

To run your own, make a secret with `npm run agent -- secret`, then:

```sh
export SCRIP_SECRET=...        # the same one the agent uses
export SCRIP_PASSWORD=...      # your choice, 16 characters or more
npm run web                    # then open http://127.0.0.1:4700/app
```

- Add people and payments, say yes or no, change limits, pause everything, see what was paid and when money runs out, and save it all for a spreadsheet.
- Each approval shows why Scrip asks and what it checked. If something looks like a scam, you must confirm you checked with the payee before you can approve.
- The dashboard changes the agent's records and never sends money itself. The agent runs separately.
- **You control the allowance contract from here with your own wallet**, such as MetaMask: change the limit and its last day, lock and unlock it, take money back, or let a new agent in. Only the wallet that owns the contract can sign these, so someone who breaks into the dashboard cannot. Scrip tries each change out first, so one that would be refused costs no fee. Money taken back can only go to that wallet. Tested with a stand-in for the wallet on a local copy of BNB mainnet, not yet with a real wallet. Putting the contract on BNB Chain is not done from the dashboard.
- It answers only on your own computer unless you set `HOST`. To reach it from elsewhere, put it behind https; it refuses to sign in without it. Whoever has the password can approve payments. [Hosting](docs/HOSTING.md) has a ready setup that runs the dashboard and the agent together on Cloudflare Workers.
- It loads nothing from other sites, not even fonts, so no one else learns that you use it. When you change the contract, your wallet and the service behind it do see that.
- **Settings** has your company's name (only you see it), light or dark colours, alerts, signing out on every device, a file with everything Scrip did, and what it is connected to. Limits are under **Rules**, and the people you pay under **Payments**.

### Alerts

Scrip can write to you on Telegram when it needs you: a payment waits for your approval, keeps failing or is late, money is running low, the allowance is too small, or it cannot read your balances. To turn it on, make a bot with Telegram's @BotFather and paste its token under **Settings**.

- **No message says who is paid, how much or for what,** because Telegram can read what bots send. It does learn that you use Scrip and when Scrip needs you.
- You hear about an approval the day before it is due. An open problem is repeated once a day, and messages only come in your sending hours.
- A payment that fails once or twice is retried without bothering you. After the third time you hear about it.
- If the agent stops, the dashboard's server tells you after about 45 minutes, so that one alert needs the server running. If the whole computer is off, no alert can come.
- The bot's token is kept encrypted with the other records and is never shown again.

### Invoices

In **New payment**, choose an invoice and Scrip fills in the form. You check it, and it waits for your approval like any other payment. In the demo you can try an ordinary invoice and one with a trick.

- **PDFs and text are read in your browser by plain code.** No AI and no other company sees them. Whatever is unclear, such as 02/01/2027 or two different totals, is left for you to fill in.
- **A Pay Address on an invoice never replaces the one you saved.** If they differ, Scrip says so, and you must confirm with the payee before you can approve. The address is never taken from an AI.
- All the text in the file is checked, also text too small or too pale for you to see.
- **Photos and scans have no text, so Scrip cannot read or check them by itself.** You can let Claude, Anthropic's AI, read them. This is off until you turn it on:

  ```sh
  ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
  export SCRIP_CLAUDE=on
  npm run web
  ```

  Even then, nothing is sent until you press **Send it to Claude** for that file. Anthropic then sees that invoice, and normally keeps it for up to 30 days. From an invoice with text, the Pay Address is removed first; on a photo it is visible. Claude never sees your payees, limits or balances, and it only fills in the form. Each reading is billed to your Anthropic account, and Scrip stops at 100 a day.

## What came from Keel

Scrip is a new product by the author of [Keel](https://github.com/Ultraviolet01/keel), an AI treasury agent on NEAR. Its code and its design are written for Scrip. Some of its ideas come from Keel: pay, ask or refuse; asking when an amount jumps by more than 25%; repeat bills that keep to the end of the month; looking for invoice text that tries to influence the checker; telling the owner what needs them; and an AI that only fills in the form. The private payments, the guard against paying twice, the allowance contract and its controls, weekly schedules, one-time approval, and reading invoices without an AI are new.

Parts of this project are written with an AI coding agent (Claude Code).
