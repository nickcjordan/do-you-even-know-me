# Do You Even Know Me?

A card game about guessing what the people you know best love and loathe, as a web app everyone plays on their own phone. A game is a 4-character code, and the code is the link: `/game/ABCD`.

- `docs/ARCHITECTURE.md`: how it is built, and the decisions behind the phone version.
- `infra/README.md`: how to deploy it.
- The rules, card text, and designs come from the designer's handoff package, in the `Do You Even Know Me - digital handoff` folder. Its brief, `HANDOFF.md`, is kept out of git; ask Nick for it. Don't change a rule without asking Nick.

## Run it locally

```sh
npm install
npm run dev
```

That starts the game server on `ws://localhost:8787` and the web app on http://localhost:5173. Games survive a server restart (they are kept in `packages/server/.data/`).

Every screen, drawn from fixtures with no server, is at http://localhost:5173/dev/gallery (dev builds only).

Locally the site has no password. To try the password screen, start the two halves yourself, with the same setting on each:

```sh
SITE_PASSWORD="pick anything" npm run dev -w @dykm/server
VITE_PASSWORD_REQUIRED=true npm run dev -w @dykm/web
```

## Try a game on your own

Open http://localhost:5173, start a new game, and join it. Then fill the other seats with stand-in players, using your game's code:

```sh
TIMEOUT_MS=3600000 node tools/bots.mjs ABCD Ana,Ben,Cy --delay 2500 --no-next --no-guess
```

Pick the first Judge and start. The bots choose at random; `--no-guess` leaves the table's guess to you, and `--no-next` leaves "next round" to you. The table's guess is on a one-minute timer: when it runs out the row is locked as it lies, whether or not you tapped "Lock the table's guess" (turn it off, or change it, under House rules in the lobby). One bot makes it Head to Head; seven or more make it Team Play.

## Check it

GitHub runs these on every pull request and on `main` (`.github/workflows/checks.yml`), along with `terraform fmt -check` and `terraform validate`. To run them yourself:

```sh
npm test            # engine and server tests
npm run typecheck   # everything (use this, not tsc -p on one package)
npm run build       # the web app and the Lambda bundle
```

## Layout

| Path | What it is |
|---|---|
| `packages/engine` | The rules, as pure TypeScript: state, commands, scoring, and what each player is allowed to see. |
| `packages/server` | The WebSocket message handler, a local dev server, and the Lambda with its DynamoDB store. |
| `apps/web` | The web app (Vite, React, TypeScript). |
| `infra` | Terraform for AWS. |
| `tools/bots.mjs` | Stand-in players for local play-testing. |
| `tools/game-log.mjs` | `node tools/game-log.mjs CODE` prints a stored game's move log (time, who, which kind of move) from the local dev store, to look into a "Something broke?" report. Add `--live` to read the live DynamoDB table with your default AWS credentials. It only reads, and never prints a card or a password. |
| `tools/share-images/make.mjs` | Redraws the link-preview picture and the Home Screen icons in `apps/web/public`. Needs Chrome or Edge. |
