# Relay

The relay lets a phone reach Oyakata on a computer away from home, without a VPN. The computer and the phone each connect out to the relay over a WebSocket, and the relay passes frames between them.

It cannot read them. The phone and the computer agree on keys of their own and seal every frame before it leaves (see `packages/core/src/relay.ts`). The relay sees only:

- the computer's id;
- when each connection opened and closed;
- how large the frames are;
- the addresses they came from.

It keeps nothing but a hash of each computer's secret.

It also serves the phone's page, so a phone needs only to scan the QR code: the page opens from the relay, and the key and the pairing code stay in the part of the address after `#`, which a browser never sends.

What the relay cannot read is what passes through it. The page that seals it comes from the relay too, so whoever runs a relay could serve a page that reads everything. Use a relay you run yourself, or one run by someone you trust as much as the computer, and deploy it only from this repository's code.

It runs on Cloudflare Workers, with one Durable Object for each computer. It uses the WebSocket Hibernation API, so a connection that is quiet costs no running time, and the computer's ping every 15 seconds is answered without waking the object.

## What it allows

- A computer connects to `/v1/pc/<id>` with an invitation the relay was given (`Authorization: Bearer <invitation>`) and a secret of its own (`X-Oyakata-PC-Secret`). The first computer to use an id names its secret, and only that secret may use the id again. When the same computer connects again, the older connection is closed.
- A phone connects to `/v1/phone/<id>`. It needs no invitation, but it reaches only that computer, and the computer turns away a phone that cannot meet it with the key from its QR code.
- Limits per computer: 4 phones; 1 MiB a frame; 1,200 frames a minute from each phone; and a phone must send its first frame within 10 seconds. When 4 are connected, a new phone takes the place of the oldest one the computer has not said is paired, or of one quiet for 45 seconds.
- Why a connection was closed is in its close code: 4401 not invited, 4404 no computer, 4408 no hello in time, 4409 the id is another computer's, 4429 too much, 4000 replaced by a newer connection.

## Setting one up

You need a Cloudflare account. Durable Objects with SQLite storage are on the free Workers plan. Keep the configuration in a folder of your own, outside this repository, for example:

```toml
# wrangler.toml
name = "oyakata-relay"
main = "<path to this repository>/apps/relay/src/index.ts"
compatibility_date = "2026-12-01"

[[durable_objects.bindings]]
name = "RELAY_ROOMS"
class_name = "RelayRoom"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["RelayRoom"]

# The phone's page: the desktop app's built renderer (`pnpm build` in apps/desktop). The relay serves
# only the page and its own files from it, as the computer does at home.
[assets]
directory = "<path to this repository>/apps/desktop/out/renderer"
binding = "ASSETS"
run_worker_first = true
html_handling = "none"
```

Then, from that folder:

```sh
npx wrangler secret put RELAY_INVITES   # one invitation a line; give each computer one
npx wrangler deploy
```

Build the page first (`pnpm build`), and deploy again after each update of the app, so the page matches the computers that use it.

An invitation is any long random text, for example the output of `openssl rand -base64 32`. Put it, with the relay's address, in the computer's relay settings. Never commit an invitation, and remove its line to turn a computer away.

To try the relay on your own computer, run `npx wrangler dev --local` from that folder, with `RELAY_INVITES` under `[vars]`.

## Checks

`pnpm test` here runs the relay's own logic under Node, with stand-ins for Cloudflare's WebSockets and Durable Object state.
