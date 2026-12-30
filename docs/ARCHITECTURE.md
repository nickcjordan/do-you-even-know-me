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
export const CATEGORIES: CategoryInfo[];      // id, letter, name, icon, color, tint, deep
export const MAIN_DECK: CardInfo[];           // index = CardId: { id, number, code, text, description, category }
export const LENS_CARDS: LensInfo[];          // index = LensId: { id, number, code, text }
export const LENS_PREFIX: string; export const LENS_LETTER: string; export const LENS_COLOR: string; export const ICON_PATHS: Record<string, string>;
```

`applyCommand` never mutates its input and never throws for a bad command: it returns `{ ok: false, error }` with wording fit to show a player. All randomness comes from `ctx.random`, so tests are deterministic. Every accepted command bumps `version` and is appended to `log` with its time (Nick wants a full move log for play-testing).

Two limits keep a stored game from being made to grow without end, since the whole game is one item in the table and the log is never trimmed:

- A game holds 24 players at most, bots included (`MAX_PLAYERS`). The 25th `join` or `addBot` is refused with "This game is full. 24 is the most that can play."
- A player may change their name 10 times in one game (`MAX_RENAMES`), counted from the log. `rename` is the one command that is accepted at any point in a game whether or not it is your turn, so it is the one that needed a number. The log itself is kept whole on purpose: `tools/game-log.mjs` prints it for a "Something broke?" report, and `replay.test.ts` plays stored logs back.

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
4. `lock`: when every seat has picked, the row is shuffled and shown to all. The Judge orders it lowest to highest and locks. The phone is the Judge's pad: it keeps the order, so nothing is written down. The Judge's lock starts the table's timer.
5. `guess`: one shared arrangement. Anyone at the table except the Judge (and the Judge's teammates, who sit out) can move cards with `setGuess`; everyone sees it live, the Judge too. The round remembers the last move as `guessMove` (who, and which card), so every phone can say "Ben moved Mullets". The phone names the card it moved in `setGuess.moved`; without that the engine works it out from the two orders. `submitGuess` locks it, and so does the timer running out (`timeUp`). See "The table's timer" below.
6. `reveal`: the Judge chooses "show all" or "show the next card" (lowest first). Nothing is timed: the timer closes the guess and stops there, and the Reveal still waits for the Judge's tap.
7. `scored`: points are shown per seat, with who played what. The Judge or host taps next round.
- Double Down may be played in `lock`, `guess`, and `reveal` while no card is revealed yet. Double Downs are public, like a token on the table.
- Scoring per card: its place (lowest is 1) plus `tableBonus` if the table had it exactly right. Double Down multiplies the place of the seat's higher card only, never the bonus.
- Reset: played cards and both Lens cards are discarded, playing seats draw back up to `handSize`, the next seat in order judges. If a deck runs out, shuffle its discard pile back in.
- Team Play: a seat is a team. The teammate who judges is `members[judgeTurns % members.length]`, with the first Judge rotated to the front of their team.

**End of a Standard or Team Play game**
- Highest total wins. If two or more seats tie for the most (and not every seat), play a tiebreak round: the Judge is the next seat in turn order after the last Judge that isn't tied; each tied seat plays one card; flip and Lens as usual; phases go flip, lens, pick, lock, reveal, scored (no table's guess and so no timer, no tokens). The owner of the highest card wins. Tiebreak places add no points.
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
| Table's guess timer (`guessSeconds`) | 0 to 180 seconds, in steps of 30. 0 is no timer |
| Head to Head rounds | 2 to 20, even |

- A change is a `RulesPatch`: only these numbers can be named in one, and anything else in it is refused. Which player counts are Standard, the number of teams, Head to Head's cards and points and its verdict bands can't be changed.
- `changeRules` checks the rules a change would leave, for every Standard player count and for Team Play, not only the count in the lobby (people can still join or leave). It refuses a row of more than 12 cards, a hand or a Mulligan no bigger than the cards a player must play, and a game that could need more cards or Lens cards than there are (counting a Mulligan for every seat and a tiebreak round), so a deck never has to be shuffled back in partway through a room's first game. A later game in the same room starts with fewer unseen cards (see "Play again" above) and shuffles the seen ones back in when it needs them.
- "Play again" keeps the game's rules. `resetRules` is the only way back to the printed ones.
- On screen (`apps/web/src/game/HouseRules.tsx`): the lobby lists what differs from the printed rules for everyone, and gives the host a stepper for each number the game in the lobby uses. A printed rule that names a changed number keeps its wording and gets a "House rule" note beside it.
- The Together verdict bands were written for 8 rounds and stay as they are, so with more or fewer rounds the verdict runs high or low. The app says so where the rounds are changed.
- The timer's stepper reads "Off", "30 sec", "1 min", "1 min 30", up to "3 min" (`showSeconds`), and it is offered in Standard and Team Play, casual included. A game with it changed lists "Table's guess timer Off (printed rules: 1 min)" like any other house rule.

## The table's timer

Added 2026-12-28, from Nick's play-test: the table talked over its shared guess for far too long, for 1 point a card. The printed rule is now "Start the one-minute timer. Everyone else arranges the cards in the order they think you chose, lowest to highest. When time's up, the row stays as it is."

- The number is `Rules.guessSeconds`, 60 as printed, 0 for no timer. It is a house rule (above). Standard and Team Play only: Head to Head has no table's guess, and a tiebreak round skips it.
- When the Judge locks, `standardLock` sets `StandardRound.guessEndsAt` to the command's time plus the seconds: a time on the server's clock, in ms. null when the game has no timer. A view carries it (`StandardRoundView.guessEndsAt`) only while the round is in `guess`.
- From that time on, `setGuess` is refused ("Time's up. The row stays as it is."). `submitGuess` still works, so "Lock the table's guess" is always a way out.
- **Why the phones say when the time is up.** Nothing on the server wakes up when a timer ends: a Lambda only runs when a message arrives, and there is no scheduler (and none was added for this). So each device counts down, and at zero it sends `{ type: 'timeUp' }`. The server never takes a phone's word for the time: `standardTimeUp` accepts it only in `guess`, with a timer set, and once its own clock (`ctx.now`) is within 250 ms of `guessEndsAt` (`TIME_UP_GRACE_MS`, for rounding). Accepted, it does exactly what `submitGuess` does: the guess stands as it lies and the round goes to `reveal`. The first one in closes the guess, and the rest are refused.
- Any player in the game may send it, the Judge and the Judge's sitting-out teammates too, so the round moves on even when every guesser's phone is asleep. A device that is only watching (a spectator, the TV page) can't: it isn't a player. If every player's phone is closed at zero, the guess closes when the first one comes back.
- A refused `timeUp` is never answered with `error`. The phone sent it on its own, so there is nobody to tell, and an error would pop up on a screen that did nothing wrong. The handler logs it and sends that one device its view again (`turnDown` in `handler.ts`), which also puts its clock right.
- **The clock.** A phone's clock can be minutes out, so every `view` message carries `now`, the server's clock as it was sent (`deps.now()`). `useGameSocket` keeps `now - Date.now()` from the latest one and hands the screens a `serverNow()` to count against. A message takes a moment to arrive, so a phone's idea of the server's time is always a touch behind: it says "time's up" slightly late, never early. A view with no `now` (a server from before this) means the phone's own clock is used.
- **Games stored before the timer** have no `rules.guessSeconds`. `guessSecondsOf(game)` in `rules.ts` is the one place that reads the number off a game: in a lobby a missing number is the printed 60, and `start` writes it into the game's rules; in a game already under way a missing number is 0. So a game that was in progress when this shipped plays on with no timer, and one still in its lobby starts with it. A view always carries a number.
- **Deploying in either order.** `now` and `timeUp` were added without a new `PROTOCOL_VERSION`. A new page on an old server sees no `guessEndsAt`, shows no timer and sends nothing (the house-rule stepper reads the printed number, and the old server refuses a change to it). An old page on a new server shows no countdown and never sends `timeUp`: the table moves cards until the time, is told "Time's up. The row stays as it is." if it tries after, and closes the guess with "Lock the table's guess" (or any phone with the new page closes it at zero).
- On screen: `game/useCountdown.ts` has the pure parts (`secondsLeft`, `timerState`, `timeUpStep`) and the two hooks, and `game/GuessTimer.tsx` draws it: the time as m:ss, a few words, and a bar that shrinks. It sits in the strip that stays at the top of the screen (`GameScreen`'s `TopStack`), so it is in view however far a long row is scrolled, and it is the same height in every state so the row never jumps under a finger. Nothing is said by hue: in the last 10 seconds the digits grow on a solid block and the words say "Last 10 seconds"; at zero the bar is empty, the words say "Time's up", and the row's handles and arrows go dead (`RankList`'s `locked`).
- The sender is in one place, `PhoneScreen` (`useTimeUp`), and it goes by the phone's real view, not what is drawn. So a phone holding several players still closes the guess while a "pass the phone" screen is up. It sends at zero and again every 4 seconds while the guess is still open, in case the message was lost.
- The TV page shows the same timer beside its title and sends nothing. The dev gallery hands every screen a clock that stands still (`galleryNow`) and no `timeUp` to send, so its timer screens look the same on every visit and fire no commands.
- Bots: nothing changed. A bot never moves a card or locks while a person is guessing, and when every guesser is a bot the first one locks at once. The server's bots never send `timeUp`; with a bot Judge and people guessing, a phone's `timeUp` closes the guess and the bot then shows the order. The scripted stand-ins in `tools/bots.mjs` send it as a phone does.

Decided by Nick's play-test request (2026-12-28): the table's guess is timed, and the Reveal is not. Readings made in building it, which Nick hasn't ruled on:

1. The time is one minute (a house rule can make it 30 seconds to 3 minutes, or turn it off).
2. At zero the row is locked as it lies, with no vote and no extra time.
3. The Judge's phone, and a sitting-out teammate's, can close the guess at zero as well as a guesser's.
4. The timer also runs when the game is played casual.

## Card codes

Also from the 2026-12-28 play-test: the Judge of a big table needed to jot down their order, so every card has a short code to write in place of its words. On the site the phone keeps the Judge's order, so the codes are there for the printed game and for talking about a card ("move T7 up").

- A code is the category's letter and the card's number, with no leading zeros: T7, F12, M50. Lens cards are L and their number: L12. The letters are in `cards.json` (`letter` on each category and on the Lens deck), and so is each card's `code`. `cards.ts` reads them as `CategoryInfo.letter`, `CardInfo.code`, `LensInfo.code` and `LENS_LETTER`. `data.test.ts` checks all 396 are unique across both decks, are letter plus number, and are 3 characters at most.
- `components/Card.tsx` shows the code in the corner across from the category tab, in every shape, where the zero-padded number used to be. It is read out with the card. It is never under 11px and grows with "Larger text". The tab and the code are one flex line, so they can't touch: on a card too narrow for both (two across a small phone with "Larger text" on, and the longest category name), the tab's words are cut with an ellipsis and the code stays whole.

## Wire protocol

See `packages/engine/src/protocol.ts`. The server sends each device a whole `GameView` after `hello` and after every accepted command. No diffs: views are small. Every `view` message also carries `now`, the server's clock in ms, for the table's timer (see "The table's timer"); it is optional, so a page from before it ignores it.

`hello` is the first thing a device says, and it decides whether there is a game to show:

| `hello` carries | No game with that code | A game with that code |
|---|---|---|
| `v: 2` | answers `noGame`, stores nothing | sends the view |
| `v: 2`, `create: true` | makes the game, sends the view | answers `codeTaken`, stores nothing (the page picks another code and asks again) |
| no `v` (a page cached from before `v: 2`) | answers `noGame`, stores nothing, whatever else it carries | sends the view |

`report` is the one message about a game that isn't a move. It carries a note ("Something broke?" in the Scores panel), and the answer, `reported`, goes to that phone only: `ok: true`, or `ok: false` with a `message` fit to show. Nothing about the game changes and no view is sent. It was added without a new protocol version: a server from before it answers `error` ("Couldn't read that message."), and the page shows that in the form with the note still in the box.

The second row is the one way a game is made. Before 2026-12-30 a `hello` with no `v` made an empty lobby for any code, and so did `join`, so a game could come to exist without anybody asking for one. Now neither does: a `join` or a `claim` for a code with no game is refused ("There's no game with that code.") and nothing is stored for the device. Every page the site has served since `v: 2` says `v: 2`, so only a page cached from before it can notice, and all it loses is making a game by opening a link. Which code a page is waiting to have made is kept in memory only (`apps/web/src/net/newGame.ts`), so a refresh, a shared link or the Back button never asks for a code twice.

A game can have 64 devices open at once (`MAX_CONNECTIONS_PER_GAME` in `handler.ts`): room for a full table, a TV, and second tabs. A `hello`, `join` or `claim` from a device the game doesn't already have, when it has 64, gets an `error` ("Too many devices have this game open. Close it on one of them, then try again.") and nothing is stored for it. Devices already in the game are not affected, and there is room again as soon as one leaves. The count is read and then added to, so a pile-up can land a few over.

## Server

- `handleMessage(deps, connectionId, message)` is shared by the dev server and the Lambda. `deps` has a `Store` (games and connections) and a `send(connectionId, ServerMessage)`.
- Writes use the game's `version` as an optimistic lock, with a short retry.
- DynamoDB: one table. Game item at `pk = GAME#<code>`, `sk = STATE`. Connection items at `pk = GAME#<code>`, `sk = CONN#<connectionId>`, plus a way to find a connection's game on `$disconnect`. Items carry a `ttl` (games 30 days after last change, connections 1 day).
- `connected` in views comes from the connection items. A connect or disconnect re-sends views to the rest of the game.
- Local dev: `npm run dev` starts the WebSocket server on `ws://localhost:8787` and Vite on `http://localhost:5173`. The web app reads `VITE_WS_URL`.
- Problem reports (`report` in `handler.ts`, the wording in `report.ts`): only a connection that is a human player of that game may send one, the note is trimmed and must be 1 to 500 characters, a game can send 5, and every game together can send 50 in a day (UTC). `deps.sendReport` is the port that passes it on: the Lambda publishes to the alerts topic (`sns-reports.ts`, the topic in `ALERTS_TOPIC_ARN`), so it arrives in the same inbox as an alarm, and the dev server prints it. The message has the time, the game's code, the reporter's name, where the game was, its version, the player count and the note. It never has a card, a hand, the password or a link. If it can't be sent the phone is told so, and one `ERROR` line is logged without the note's text.
- The report count is not in the game. It is its own item, `pk = GAME#<code>`, `sk = REPORTS`, counted up by one conditional update (`countReport`: add 1 only while the count is under 5), with the place given back if the send fails. It is kept out of the game item on purpose: every save replaces that whole item, so a count beside the game's JSON would be wiped by the next move, and putting it inside the game would mean a new game version, a save that can lose a race with a move, and a redraw on every phone for something that isn't a move. The dev server keeps the count in memory.
- The day's count is one more item, `pk = REPORTS#<day>` (the UTC date, as `2026-12-25`), `sk = COUNT`, counted the same way (`countDayReport`: add 1 only while the count is under 50) and dropped by its `ttl` two days later. A game costs nothing to make, so five a game was no limit for somebody making games to send reports from. A report takes its place in the game's count first and then in the day's. When the day is full the game's place is given back and the phone is told "No more reports can be sent today. Please try again tomorrow."; when the send fails both places are given back.
- `node tools/game-log.mjs CODE` prints a stored game's move log (time, who, which kind of move) to go with a report; `--live` reads the table. It only reads. A guess the timer closed shows as a `timeUp` move where a `submitGuess` would be.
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
- Two steps have nothing private in them and need no handover: the table's guess (drawn for one of the guessers on the phone, never for the Judge) and a round's scores (whoever holds the phone taps "Next round" when the Judge or the host is on it). Both are drawn with nothing of one player's own: no hand, no picks, no "your card". The table's timer shows on every one of the phone's screens during the guess, the handover screen too, and the phone says "time's up" at zero whichever of them is showing.
- When nobody on the phone is up, it shows the table as a spectator sees it, and who the game is waiting on. From there, and from the table's guess, a player can ask for their own screen (to see their hand or play Double Down), which starts with a handover too.

## Web app

- Routes: `/` (home), `/game/:code` (lobby, game, results), `/game/:code/tv` (the game on a big screen), `/rules` (the rules, word for word from `rules.md`).
- Phone first: built for a 375px-wide screen held in one hand on a couch; fine on a laptop.
- The look follows the handoff's "Visual identity": Plus Jakarta Sans (500 and 700), the corner-tab main-deck card (tinted version), the title-block Lens card, the logo, the tokens drawn from `design/token-symbols.svg`, the mode colors, and the rulebook's box-with-corner-tab style.
- Nick is red-green colorblind: never carry meaning by hue alone. Love It and Loathe It always show the heart or broken heart plus the words. Categories always show their icon and name.
- A small fixed type scale and spacing scale, used consistently.
- Terminology and tone exactly as the handoff's "The designer's preferences".
- No timed or simultaneous reveals anywhere. Every reveal waits for a tap. The one clock in the game is on the table's guess, and all it does is close the guess.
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
- It only watches: `useGameSocket(code, siteKey, true)` says no player id, lists no held players and never asks for a game to be made, so it gets the spectator's view, takes no seat and makes nobody look "here". An unknown code says there is no game. During the table's guess it shows the timer, big, beside the title; it never sends `timeUp`.
- Everything is sized in one unit, 1% of a 16:9 box fitted to the window, so a 720p TV, a 1080p TV and a laptop window differ only in scale. A portrait window gets one scrolling column.
- The screens are in `apps/web/src/tv/`, with what they say worked out by the pure `tvModel.ts`. `/dev/gallery` shows every one from fixtures.

## Not in the first version

- Per-person votes on the table's guess (a house rule in the handoff).
