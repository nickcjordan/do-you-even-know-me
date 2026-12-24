# Architecture

"Do You Even Know Me?" as a web app people play together, each on their own phone. The game's rules, card text, and look come from the handoff package (`Do You Even Know Me - digital handoff/dykm-handoff/`): read `HANDOFF.md` and `rules.md` there before changing game behavior. **Don't change or add a rule without asking Nick.**

## What carries over from Empire

Empire (`nickcjordan/Empire`, live at empire.xalians.com) is the model for architecture and linkability:

- A static single-page app in an S3 bucket behind CloudFront, on a subdomain of xalians.com.
- A game is a 4-character code, and the code is the URL: `/game/ABCD`. The link is the invite. No accounts.
- The home page has "New Game" (makes a code and goes to it) and "Enter Game Code".
- Realtime through an API Gateway WebSocket opened with `?code=ABCD`. Client messages carry an `action` field.
- Lambda and DynamoDB behind it.

What changes: the game state lives on the server (Empire kept it in each browser, so a refresh lost it), the backend is in this repo, and the infrastructure is Terraform.

## Layout

| Path | What it is |
|---|---|
| `packages/engine` | Pure TypeScript, no I/O. Types (`types.ts`), wire protocol (`protocol.ts`), card data (`cards.json`, copied from the handoff), the rules as a reducer, and per-player views. |
| `packages/server` | The message handler (shared), a local dev WebSocket server with an in-memory store, and the Lambda entry with a DynamoDB store. |
| `apps/web` | Vite + React + TypeScript single-page app. |
| `infra` | Terraform: S3, CloudFront, Route 53, API Gateway WebSocket, Lambda, DynamoDB. |

## Engine API (`@dykm/engine`)

```ts
export const DEFAULT_RULES: Rules;
export function createGame(code: string, now: number): Game;
export function applyCommand(game: Game, by: PlayerId | null, command: Command, ctx: { now: number; random: () => number }): CommandResult;
export function viewFor(game: Game, viewer: PlayerId | null, connected: ReadonlySet<PlayerId>): GameView;
export function modeForPlayerCount(n: number, rules: Rules): Mode | null;
// card data
export const CATEGORIES: CategoryInfo[];      // id, name, icon, color, tint, deep
export const MAIN_DECK: CardInfo[];           // index = CardId: { id, number, text, description, category }
export const LENS_CARDS: LensInfo[];          // index = LensId: { id, number, text }
export const LENS_PREFIX: string; export const LENS_COLOR: string; export const ICON_PATHS: Record<string, string>;
```

`applyCommand` never mutates its input and never throws for a bad command: it returns `{ ok: false, error }` with wording fit to show a player. All randomness comes from `ctx.random`, so tests are deterministic. Every accepted command bumps `version` and is appended to `log` with its time (Nick wants a full move log for play-testing).

`viewFor` is the only way state reaches a client. It must never include: other seats' hands, who played a card before scoring, the Judge's order before it is revealed (except to the Judge), the Lens options (except to the Judge during the lens phase), or the decks.

## Game flow decisions

These fill gaps the rules leave for a phone version. Rules themselves are in `rules.md`.

**Lobby**
- A game exists only once somebody asks for one: "New game" on the home page (or on the "no game with this code" page) makes it. Opening `/game/CODE` for a code nobody made a game with stores nothing and shows "There's no game with this code", so a mistyped code never looks like a real, empty game. The first person to join is the host. If the host leaves the lobby, the next player becomes host.
- Mode follows the player count when the host starts: 2 is Head to Head, 3 to 7 is Standard, 8 or more is Team Play.
- Turn order is the lobby order (join order). The host picks the first Judge ("Whoever has the next birthday"); the game can't start until they do.
- Team Play: 4 teams, auto-filled evenly as people join; the host can move people or shuffle. Each team needs 2 or more.
- Host options: casual (Standard and Team Play), and Together or Versus (Head to Head).
- House rules: in the lobby the host can change some of the game's numbers (`setRules`) or put the printed ones back (`resetRules`). See "House rules" below.
- After the game starts nobody new can join as a player. Opening the link shows a spectator view with "That's me" buttons to claim a seat (for a new phone or cleared storage). Identity is on the honor system: a device stores its player id per game code in localStorage.

**Standard and Team Play round** (phases in `StandardPhase`)
1. `flip`: the Judge taps to flip the heart token; the server picks Love It or Loathe It at random.
2. `lens`: the Judge sees two Lens cards and picks one; everyone then sees it. Skipped when casual.
3. `pick`: each playing seat picks `cardsEach` cards from its hand (final once submitted; the cards leave the hand). A seat may Mulligan before it picks. In Team Play any teammate can submit for the team, and teammates see the team's hand and picks.
4. `lock`: when every seat has picked, the row is shuffled and shown to all. The Judge orders it lowest to highest and locks.
5. `guess`: one shared arrangement. Anyone at the table except the Judge (and the Judge's teammates, who sit out) can move cards with `setGuess`; everyone sees it live, the Judge too. The round remembers the last move as `guessMove` (who, and which card), so every phone can say "Ben moved Mullets". The phone names the card it moved in `setGuess.moved`; without that the engine works it out from the two orders. `submitGuess` locks it.
6. `reveal`: the Judge chooses "show all" or "show the next card" (lowest first). Nothing is timed.
7. `scored`: points are shown per seat, with who played what. The Judge or host taps next round.
- Double Down may be played in `lock`, `guess`, and `reveal` while no card is revealed yet. Double Downs are public, like a token on the table.
- Scoring per card: its place (lowest is 1) plus `tableBonus` if the table had it exactly right. Double Down multiplies the place of the seat's higher card only, never the bonus.
- Reset: played cards and both Lens cards are discarded, playing seats draw back up to `handSize`, the next seat in order judges. If a deck runs out, shuffle its discard pile back in.
- Team Play: a seat is a team. The teammate who judges is `members[judgeTurns % members.length]`, with the first Judge rotated to the front of their team.

**End of a Standard or Team Play game**
- Highest total wins. If two or more seats tie for the most (and not every seat), play a tiebreak round: the Judge is the next seat in turn order after the last Judge that isn't tied; each tied seat plays one card; flip and Lens as usual; phases go flip, lens, pick, lock, reveal, scored (no table's guess, no tokens). The owner of the highest card wins. Tiebreak places add no points.
- If every seat is tied, they share the win.

**Head to Head** (phases in `H2HPhase`)
- The first Judge is players[0]; Judge and Guesser swap every round. Every round is a Love It round. No power tokens.
- `lens` (Judge picks one of two), `lock` (5 cards dealt face up, Judge orders and locks), `guess` (Guesser arranges and submits; the app computes the count), `second` (count shown; Guesser may rearrange, then submits), `reveal` (second count shown; the Judge taps to show the real order), `scored`.
- A perfect first guess skips `second` and scores `perfectFirstGuess` (6). Otherwise the Guesser scores `pointsPerRight` per card right on the second count.
- Together: after 8 rounds, show the combined score and its verdict band. Versus: higher total wins; if tied, play one more round each, up to `maxExtraPairs` pairs, then a shared win.

**Play again**
- A room doesn't get the last game's cards straight back. "Play again" notes every card and Lens card that left the draw piles (`Game.seen`, worked out by `seenAfter` in `packages/engine/src/seen.ts`), and the next game, in whatever mode, starts with only the others shuffled into its draw piles and the seen ones as its discard piles (`freshDecks`). So the same "shuffle the discard pile back in" that covers a deck running out mid-game covers a room that has been through the deck, the opening deal included. When nothing is left unseen, the list is dropped and the game starts from a full shuffle.
- `seen` is only on the game in the lobby between two games: the next start uses it up, and the play's own piles carry it from there. It is never part of a view, and nobody is told. A room's first game has none and is dealt exactly as it always was (the same calls to `random` in the same order), so stored move logs replay as before. A game stored before this was kept has no `seen`, which reads as nothing seen.

## House rules

Every number in the game is in `Game.rules`, copied from `DEFAULT_RULES` when the game is made, and the engine reads all of them from there. `packages/engine/src/house-rules.ts` lets the host change some of them for one game, in the lobby:

| Number | Range |
|---|---|
| Hand size | 3 to 10 |
| Cards each, for each Standard player count and for Team Play | 1 to 3 |
| Turns as Judge, for each Standard player count and for Team Play | 1 to 5 |
| Table bonus | 1 to 5 |
| Double Down multiplier | 2 to 4 |
| Mulligan draw | 3 to 10 |
| Lens choices | 1 to 4 |
| Head to Head rounds | 2 to 20, even |

- A change is a `RulesPatch`: only these numbers can be named in one, and anything else in it is refused. Which player counts are Standard, the number of teams, Head to Head's cards and points and its verdict bands can't be changed.
- `changeRules` checks the rules a change would leave, for every Standard player count and for Team Play, not only the count in the lobby (people can still join or leave). It refuses a row of more than 12 cards, a hand or a Mulligan no bigger than the cards a player must play, and a game that could need more cards or Lens cards than there are (counting a Mulligan for every seat and a tiebreak round), so a deck never has to be shuffled back in partway through a room's first game. A later game in the same room starts with fewer unseen cards (see "Play again" above) and shuffles the seen ones back in when it needs them.
- "Play again" keeps the game's rules. `resetRules` is the only way back to the printed ones.
- On screen (`apps/web/src/game/HouseRules.tsx`): the lobby lists what differs from the printed rules for everyone, and gives the host a stepper for each number the game in the lobby uses. A printed rule that names a changed number keeps its wording and gets a "House rule" note beside it.
- The Together verdict bands were written for 8 rounds and stay as they are, so with more or fewer rounds the verdict runs high or low. The app says so where the rounds are changed.

## Wire protocol

See `packages/engine/src/protocol.ts`. The server sends each device a whole `GameView` after `hello` and after every accepted command. No diffs: views are small.

`hello` is the first thing a device says, and it decides whether there is a game to show:

| `hello` carries | No game with that code | A game with that code |
|---|---|---|
| `v: 2` | answers `noGame`, stores nothing | sends the view |
| `v: 2`, `create: true` | makes the game, sends the view | answers `codeTaken`, stores nothing (the page picks another code and asks again) |
| no `v` (a page cached from before this) | makes an empty lobby, as it always did | sends the view |

`report` is the one message about a game that isn't a move. It carries a note ("Something broke?" in the Scores panel), and the answer, `reported`, goes to that phone only: `ok: true`, or `ok: false` with a `message` fit to show. Nothing about the game changes and no view is sent. It was added without a new protocol version: a server from before it answers `error` ("Couldn't read that message."), and the page shows that in the form with the note still in the box.

The last row of the table is what lets the site and the Lambda be deployed in either order. Which code a page is waiting to have made is kept in memory only (`apps/web/src/net/newGame.ts`), so a refresh, a shared link or the Back button never asks for a code twice. `join` still makes the lobby if there is none, as before: a page only says `join` after a `hello` has shown it a game.

## Server

- `handleMessage(deps, connectionId, message)` is shared by the dev server and the Lambda. `deps` has a `Store` (games and connections) and a `send(connectionId, ServerMessage)`.
- Writes use the game's `version` as an optimistic lock, with a short retry.
- DynamoDB: one table. Game item at `pk = GAME#<code>`, `sk = STATE`. Connection items at `pk = GAME#<code>`, `sk = CONN#<connectionId>`, plus a way to find a connection's game on `$disconnect`. Items carry a `ttl` (games 30 days after last change, connections 1 day).
- `connected` in views comes from the connection items. A connect or disconnect re-sends views to the rest of the game.
- Local dev: `npm run dev` starts the WebSocket server on `ws://localhost:8787` and Vite on `http://localhost:5173`. The web app reads `VITE_WS_URL`.
- Problem reports (`report` in `handler.ts`, the wording in `report.ts`): only a connection that is a human player of that game may send one, the note is trimmed and must be 1 to 500 characters, and a game can send 5. `deps.sendReport` is the port that passes it on: the Lambda publishes to the alerts topic (`sns-reports.ts`, the topic in `ALERTS_TOPIC_ARN`), so it arrives in the same inbox as an alarm, and the dev server prints it. The message has the time, the game's code, the reporter's name, where the game was, its version, the player count and the note. It never has a card, a hand, the password or a link. If it can't be sent the phone is told so, and one `ERROR` line is logged without the note's text.
- The report count is not in the game. It is its own item, `pk = GAME#<code>`, `sk = REPORTS`, counted up by one conditional update (`countReport`: add 1 only while the count is under 5), with the place given back if the send fails. It is kept out of the game item on purpose: every save replaces that whole item, so a count beside the game's JSON would be wiped by the next move, and putting it inside the game would mean a new game version, a save that can lose a race with a move, and a redraw on every phone for something that isn't a move. The dev server keeps the count in memory.
- `node tools/game-log.mjs CODE` prints a stored game's move log (time, who, which kind of move) to go with a report; `--live` reads the table. It only reads.
- The site can have one shared password (`SITE_PASSWORD` on the server). It is checked once, when a socket opens (`mayConnect` in `handler.ts`): the device gives it as `&key=` beside `?code=`, and without it the connection is refused, so nothing behind the password ever runs for a stranger. The web app is built knowing whether to ask (`VITE_PASSWORD_REQUIRED`), keeps what worked in localStorage, and puts it after the `#` of the invite links it shares. `infra/README.md` has how to set it.

## Bots

- The host can seat bots in the lobby to fill a table (`addBot`: host only, lobby only), and `kick` removes one. A bot is a `Player` with `bot: true` (`PlayerView.bot` on a phone), a name from `BOT_NAMES` and an id that starts `bot-`. It counts toward the mode like anyone else. It is never the host: when the host leaves, the role goes to the next person, not to a bot. It has no phone, so it is never "connected", and nobody can claim its seat.
- The brain is `packages/engine/src/bots.ts`. `botMoveFromView(view, random)` is given a `GameView` and nothing else, and `botMove(game, botId, random)` hands it `viewFor(game, botId)`. So a bot knows what a player in its seat would see, and no more.
- Each bot has a steady taste: `botTaste(botId, card)` is a number worked out from the two ids, the same every time. A bot puts cards in order by it, and Loathe It turns the order round. As Judge it flips, picks a Lens with the dice, locks its order and shows the whole Reveal at once. As a player it plays the cards that rank highest for it. It never plays Mulligan or Double Down.
- What bots leave to people: the table's guess (a bot moves no card and never locks while a person is among those guessing; when every guesser is a bot, the first of them arranges by its own taste and locks), a team's pick when the team has a person on it, and "Next round" (the host may always tap it, and the host is a person).
- The server moves them (`packages/server/src/bot-moves.ts`). After a command is accepted, `playBots` applies bot moves until no bot has one (`MAX_BOT_MOVES` at most), then the handler saves once and sends each phone one view. A round with bots costs no more messages than one without.
- `tools/bots.mjs` is something else: scripted stand-ins that connect over the socket as phones do, for testing. Its `--bots N` makes the hosting stand-in seat N of the game's own bots.

## One phone, several players

- A phone can hold more than one player of a game. In the lobby "Add someone on this phone" sends `{ action: 'addHeld', code, name }`. The server adds the player and answers `{ type: 'held', code, playerId }`, and the phone goes on showing whoever it was showing. The phone keeps the ids it holds in localStorage (`dykm:held:CODE`, `net/heldStore.ts`) and sends them as `held` in `hello` when it reconnects.
- The connection record carries the list (`Connection.held`; a `held` attribute on the DynamoDB connection item, left off when empty). Everyone on it counts as connected, not only the player on screen. It grants nothing else: a view is only ever built for the one player a connection is showing, and showing another is the same `claim` any phone can make.
- A `claim` from one player to another on the same connection changes nobody's "connected", so only that phone is sent a view.
- Pass the phone: `game/sharedPhone.ts` (pure) decides what the screen may show, and `game/PhoneScreen.tsx` wraps `GameScreen` with it. A phone with one player gets `GameScreen` untouched.
- During a game, a phone with two or more players works out who is up from `actingNow(view)`. If a held player is up, the whole screen says "Pass the phone to Ben", with a button "I'm Ben". Only that tap switches the phone to Ben and shows his screen. The tap is forgotten as soon as anything else is on the screen, so a hand, a pick or the Judge's order is never showing while the phone is on its way to someone.
- Two steps have nothing private in them and need no handover: the table's guess (drawn for one of the guessers on the phone, never for the Judge) and a round's scores (whoever holds the phone taps "Next round" when the Judge or the host is on it). Both are drawn with nothing of one player's own: no hand, no picks, no "your card".
- When nobody on the phone is up, it shows the table as a spectator sees it, and who the game is waiting on. From there, and from the table's guess, a player can ask for their own screen (to see their hand or play Double Down), which starts with a handover too.

## Web app

- Routes: `/` (home), `/game/:code` (lobby, game, results), `/game/:code/tv` (the game on a big screen), `/rules` (the rules, word for word from `rules.md`).
- Phone first: built for a 375px-wide screen held in one hand on a couch; fine on a laptop.
- The look follows the handoff's "Visual identity": Plus Jakarta Sans (500 and 700), the corner-tab main-deck card (tinted version), the title-block Lens card, the logo, the tokens drawn from `design/token-symbols.svg`, the mode colors, and the rulebook's box-with-corner-tab style.
- Nick is red-green colorblind: never carry meaning by hue alone. Love It and Loathe It always show the heart or broken heart plus the words. Categories always show their icon and name.
- A small fixed type scale and spacing scale, used consistently.
- Terminology and tone exactly as the handoff's "The designer's preferences".
- No timed or simultaneous reveals anywhere. Every reveal waits for a tap.
- On a phone the card lists come first: a list a player sorts uses compact rows, and where they have already read the cards (the table's guess, the Guesser's guess) the card descriptions are tucked behind "Show descriptions". Rule lines are never reworded, only placed.
- The screen is kept awake while a game is being played and while the lobby's QR code is showing (`useWakeLock`). It is a request the phone may refuse, and nothing depends on it.
- The lobby's QR code and "Share link" both carry the site password in the link's `#k=` part, so a guest scans and is in.
- "Larger text" in the Scores panel is one attribute on `<html>` (`data-text="large"`, `src/textSize.ts`), which `tokens.css` turns into a root font size of 125% and `--text-scale: 1.25`. The six type sizes are in rem, so they all follow; `card.css` uses `--text-scale` for the cards a phone shows (rows grow whole, a hand card's words grow inside its width, a Lens card gets taller if it must). Spacing and touch targets don't change. It is kept in localStorage (`dykm:text`) and set by a small script in the `<head>` of `index.html`, before anything is drawn, so the page never shows at the usual size first. The TV page never takes it: it has its own unit. Where the larger words need room, a rule under `html[data-text='large']` makes it (the status box's Scores button goes under the round's tab when the two don't fit side by side). With the switch off every size works out exactly as before. A screen that no longer fits scrolls; the gallery's phone screens were checked with it on at 375 x 812 and 360 x 640.
- "Something broke?" in the Scores panel (`game/ReportProblem.tsx`) is shown to players, not to a device that is only watching. `useGameSocket`'s `report` sends the note and always answers: with the server's `reported`, with "not connected" if the socket is down or closes, or after 12 seconds with no answer. The form says "Sent. Thanks.", or what went wrong, and then the words are still in the box.
- Round history needs nothing new from the server: a view already holds every finished round. `game/roundHistory.ts` reads it for the "Past rounds" list in the Scores panel and for the highlights and round-by-round list on the results screen.
- Link previews and the Home Screen icon: `index.html` has Open Graph tags, and the pictures in `apps/web/public` (`og.png`, the icons) are drawn by `node tools/share-images/make.mjs` and kept in git. A preview picture needs a whole address, so the build fills in `VITE_SITE_URL` (`infra/deploy-web.sh` sets it). The manifest says `"display": "browser"` on purpose: an iPhone gives a Home Screen app its own storage, which would forget the password and which player the phone is.

## Who the game is waiting on

- `actingNow(view)` in `packages/engine/src/turn.ts` lists the players with a move to make, worked out from the parts of a view every device gets. The away marks, the your-move cue, the TV page, the bots and the pass-the-phone flow all read it, so they agree.
- Away: `isAway(player)` in `game/presence.ts` is the one place that says what away means (no live connection, and not a bot). Waiting lines name who is awaited and add "Cleo's phone is away." The Scores panel shows Here or Away per player. Away is always a hollow dot, a dashed edge and the word, never hue alone.
- The cue: when the move becomes a phone's own while its page is open, it buzzes where it can, plays a two-note chime and pulses the status box once, and the tab's title starts "Your move". `game/moveCue.ts` holds the decision (`shouldCue`), `moveSound.ts` the noise, `useMoveCue.ts` the hook, called once in `GameScreen`. "Sound on your move" in the Scores panel turns the chime off (`dykm:sound` in localStorage). At a round's scores the host is only cued when the Judge can't tap "Next round" (a bot, or a phone that is away), so the cue keeps meaning something.

## The TV page

- `/game/:code/tv` shows the row, the scores and who the game is waiting on, for the room. "Show on a TV" in the lobby and in the Scores panel opens it in a new tab, with the site password in the link as an invite link has.
- It only watches: `useGameSocket(code, siteKey, true)` says no player id, lists no held players and never asks for a game to be made, so it gets the spectator's view, takes no seat and makes nobody look "here". An unknown code says there is no game.
- Everything is sized in one unit, 1% of a 16:9 box fitted to the window, so a 720p TV, a 1080p TV and a laptop window differ only in scale. A portrait window gets one scrolling column.
- The screens are in `apps/web/src/tv/`, with what they say worked out by the pure `tvModel.ts`. `/dev/gallery` shows every one from fixtures.

## Not in the first version

- Per-person votes on the table's guess (a house rule in the handoff).
