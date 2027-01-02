# Putting Scrip online

There are two pieces, and they are kept apart on purpose.

| | The public site | Your own Scrip |
| --- | --- | --- |
| What | The website and the demo | Your dashboard and the agent that pays |
| For | Anyone | You |
| Holds | No keys, no records, nothing private | Your secret and your encrypted records |
| Runs on | Any host for plain files. `vercel.json` is ready for Vercel | One small server with a disk. `Dockerfile` and `fly.toml` are ready for Fly.io |

Nothing on the public site can reach your own Scrip. If someone opens `/app` there, it says that there is no agent.

## The public site

It is online at https://scrip-henna.vercel.app, and every push to `main` updates it.

To host it yourself, import the repository in Vercel, or run `vercel` in its folder. There is nothing to set. On another host, build with `npm run build -w web`, serve `web/dist`, and send every path that is not a file to `index.html`.

## Your own Scrip

You need the `fly` command, a Fly.io account and a name for the app. Run these in the repository's folder:

```sh
npm run agent -- secret                          # keep a copy offline: it controls the money
fly apps create your-name
fly secrets import --stage -a your-name          # paste the lines below, then press Ctrl+D
fly deploy --ha=false -a your-name
```

The lines to paste:

```
SCRIP_SECRET=the secret
SCRIP_PASSWORD=your choice, 16 characters or more
BSC_RPC_URL=https://a BNB Chain node
ANOMA_BACKEND_URL=from Heliax
ANOMA_INDEXER_URL=from Heliax
ANOMA_HEADERS=from Heliax, if they give you a key
SCRIP_ALLOWANCE=the allowance contract's address, once there is one
```

Leave out the ones you do not have yet: with the agent off, only the first two are needed. Then open `https://your-name.fly.dev/app`.

### Turning the agent on

`SCRIP_AGENT` in `fly.toml` decides what the agent does. Change it and run `fly deploy --ha=false -a your-name` again.

1. `off`: only the dashboard runs. Add people, payments and limits.
2. `preview`: it looks at your balances and shows what it would pay. It sends nothing.
3. `live`: it pays.

### Rules for keeping it safe

- **One server only.** Never scale it to two or copy its disk to a second one. Each would miss what the other pays.
- **Do not go back to an old copy of the disk** unless the disk is lost. Fly.io keeps a copy of each of the last 5 days. If you must use one, the agent notices that it is old, pauses everything and tells you. Ask your payees what arrived, skip what was already paid, then resume.
- **Keep your own copy of the secret.** Fly.io never shows it again, and without it the private balance and the records cannot be opened.
- Whoever controls your Fly.io account can read the secret from the running server. Protect that account with two-factor sign-in, and keep the allowance small.
- Logs hold counts only: no names, amounts or dates of payments.

## What was tried

On 1 January 2027, on a local computer: the image was built and run with 512 MB of memory, of which it used about 185. Records survive a new container. A killed agent is started again after about a minute while the dashboard stays up. A wrong secret, a missing one and a mistyped `SCRIP_AGENT` each stop it with a clear message. Fly.io's own tool accepts `fly.toml`, and Vercel's own tool builds the public site from `vercel.json`. The public site went online on 2 January 2027. The server has not been put online yet.
