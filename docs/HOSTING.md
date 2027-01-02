# Putting Scrip online

There are two pieces, and they are kept apart on purpose.

| | The public site | Your own Scrip |
| --- | --- | --- |
| What | The website and the demo | Your dashboard and the agent that pays |
| For | Anyone | You |
| Holds | No keys, no records, nothing private | Your secret and your encrypted records |
| Runs on | Any host for plain files. `vercel.json` is ready for Vercel | Cloudflare Workers, in `cloud/`. Or any one server with a disk, with the `Dockerfile` |

Nothing on the public site can reach your own Scrip. If someone opens `/app` there, it says that there is no agent.

## The public site

It is online at https://usescrip.vercel.app, and every push to `main` updates it.

To host it yourself, import the repository in Vercel, or run `vercel` in its folder. There is nothing to set. On another host, build with `npm run build -w web`, serve `web/dist`, and send every path that is not a file to `index.html`.

## Your own Scrip, on Cloudflare Workers

You need a Cloudflare account; the free plan is meant to be enough (see below). Run these in the repository's folder:

```sh
npm install
npm run agent -- secret                          # keep a copy offline: it controls the money
cd cloud
npx wrangler login                               # opens your browser
npx wrangler secret put SCRIP_SECRET             # paste the secret when it asks
npx wrangler secret put SCRIP_PASSWORD           # your choice, 16 characters or more
npm run deploy
```

If the first `secret put` asks whether to create the worker, say yes. The last command prints the address. Add `/app` to it and sign in. The worker is called `scrip`; to use another name, change `name` in `cloud/wrangler.jsonc` first, not later.

Before the agent can look at anything, it needs these too, each with `npx wrangler secret put`:

| Name | What it is |
| --- | --- |
| `BSC_RPC_URL` | A BNB Chain node |
| `ANOMA_BACKEND_URL`, `ANOMA_INDEXER_URL` | From Heliax |
| `ANOMA_HEADERS` | From Heliax, if they give you a key |
| `SCRIP_ALLOWANCE` | The allowance contract's address, once there is one |

To let Claude read photos and scans, add `SCRIP_CLAUDE` with the value `on`, and your `ANTHROPIC_API_KEY`.

### Turning the agent on

`SCRIP_AGENT` in `cloud/wrangler.jsonc` decides what the agent does. Change it and run `npm run deploy` again.

1. `off`: only the dashboard runs. Add people, payments and limits.
2. `preview`: it looks at your balances and shows what it would pay. It sends nothing.
3. `live`: it pays.

### How it works there

- The dashboard, the agent and the records live in one Durable Object. Cloudflare runs only one of it at a time, so two agents cannot pay the same bill.
- Cloudflare stores a change before it lets anything leave the object. So a payment is always written down before it is sent, as on a computer.
- A clock wakes the agent every minute. It works every 5 minutes, or every minute while money is on its way.
- Being signed in survives a restart. Only a fingerprint of each sign-in is kept, encrypted with the other records.

### Does the free plan fit?

| | Free plan | Scrip |
| --- | --- | --- |
| Size of the program | 3 MB | 0.74 MB |
| Calls to other services in one round | 50 | 37 in the busiest round of our test. A slow BNB Chain adds some |
| Requests a day | 100,000 | About 3,000, plus your visits |

If a round ever runs out of calls, it stops there, and the next one carries on without paying twice. If that keeps happening, Cloudflare's paid plan allows far more. On the free plan, someone who floods your address with visits can use up the day's requests, and then nothing is paid until the next day.

## Your own Scrip, on any server

The `Dockerfile` runs the dashboard and the agent together, and keeps the records in `/data`. Give it a disk there, the settings above as environment variables, `SCRIP_AGENT`, and https in front.

## Rules for keeping it safe

- **One Scrip for each secret.** Never run a second one, also not on your own computer, while the first is on. Each would miss what the other pays.
- **Do not go back to an old copy of the records** unless they are lost. If you must, the agent notices that they are old, pauses everything and tells you. Ask your payees what arrived, skip what was already paid, then resume.
- **Do not delete the worker.** Its records go with it.
- **Keep your own copy of the secret.** The host never shows it again, and without it the private balance and the records cannot be opened.
- The host can read the secret while Scrip runs, and so can whoever controls your account there. Protect that account with two-factor sign-in, and keep the allowance small.
- Logs hold counts only: no names, amounts or dates of payments. On Cloudflare, its own lines about each visit are switched off.

## What was tried

**Cloudflare, on 2 January 2027, in its runtime on a local computer.** A made-up AnomaPay and BNB Chain stood in for the real ones. The agent drew from the allowance, moved two currencies into the private balance and paid two people. The power was cut at the moment AnomaPay had a payment and Scrip did not know it yet, and five more times after that. Everyone was paid exactly once, and the owner stayed signed in. Every page and button check of the dashboard passed too. **It has not been put online yet.** What only the real thing can show: the limits above as Cloudflare counts them, and how it behaves over days.

**Any server, on 1 January 2027.** The image was built and run with 512 MB of memory, of which it used about 185. Records survive a new container. A killed agent is started again after about a minute while the dashboard stays up. A wrong secret, a missing one and a mistyped `SCRIP_AGENT` each stop it with a clear message.

**The public site** went online on 2 January 2027.
