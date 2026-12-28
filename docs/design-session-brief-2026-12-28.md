# Brief for the design session: two rule changes from the first games (2026-12-28)

This is for the session in the "Whoonu" project that owns the physical game: the rulebook notes, the card print generator, the printed rulebook, and the parts. It was written by the session that builds the web version (knowme.xalians.com), which can't reach that project's files.

Nick played the printed game with family over Christmas 2026 and asked for two changes. The rules text, the card data, and the web app already have them. What's left is everything that lives in the Whoonu project. Nick is not reprinting now: this is so the next printed version starts from the right rules.

## The two changes

**1. A timer on the table's guess.** Nick: the table's guess was great, but people spent far too long on it, for a single point a card. The Judge now starts a one-minute timer when they say "Locked." When time's up, the row stays as it is. The table can still finish early.

**2. The Judge's pad, and a short code on every card.** Nick: with 3 or 4 cards the Judge can hold their order in their head, but with a bigger row they couldn't, and ended up writing it on scratch paper. The game now includes a Judge's pad and pen. The Judge writes their order on it before saying "Locked," and it passes left with the heart token. So the Judge doesn't write whole phrases, every card has a short code.

## Already done (don't redo)

- **The rulebook doc** (https://claude.ai/artifact/Vkk2aqK93uUZDWwTBoTfrP) was edited directly on 2026-12-28, from rev 243 to rev 247. The wording is below.
- **The web version's repo** (`nickcjordan/do-you-even-know-me`): `rules.md` and `cards.json` in the handoff package, the reference export of the doc, and the app itself.

## The new wording, exactly as it now stands in the rulebook doc

What's in the box, two new rows after the heart token:

| Component | Count | Used in |
| --- | --- | --- |
| Judge’s pad and pen | 1 | Standard, Team Play |
| One-minute timer | 1 | Standard, Team Play |

Setup, step 5:

> Whoever has the next birthday is the first Judge and takes the heart token and the Judge’s pad.

Playing a round, steps 4, 5, and 8:

> 4. **Lock in.** Shuffle the pile and lay the cards face up. Without a word, decide your order, lowest to highest. Write it on the Judge’s pad, then say “Locked.” Nobody talks about the cards until you do, and your order is final.
>
>    *Highest is the one you love most (or loathe most).*
>
>    *Every card has a short code in its top corner, like T7. Write those, not the whole card, and keep the pad to yourself.*
>
> 5. **The table’s guess.** Start the one-minute timer. Everyone else arranges the cards in the order they think you chose, lowest to highest. When time’s up, the row stays as it is.
>
>    *Try not to react while they do. Can’t agree? Vote, and a tie leaves the card where it is.*
>
> 8. **Reset.** Discard the played cards and both Lens cards. Everyone else draws back up to 6. Pass the heart token and the Judge’s pad to your left. They're the next Judge.

Nothing else in the rules changed. The tiebreak round has no table's guess, so no timer. Head to Head is untouched.

Under "Main deck", a new paragraph and table explain the codes.

## The card codes

A code is the category's letter and the card's number, with no leading zeros and nothing between them: T7, F12, M50. A Lens card is L and its number: L12. There are 396 codes, none repeated, and none longer than 3 characters. The number is the one already printed on each card, so the December 2026 deck still works: the Judge reads the category off the tab and the number off the corner.

| Category | Letter | Codes |
| --- | --- | --- |
| Travel | T | T1 to T50 |
| Food & Drink | F | F1 to F50 |
| Screens & Media | M | M1 to M50 |
| Small Pleasures | P | P1 to P30 |
| Social Life | S | S1 to S30 |
| Adulting | A | A1 to A30 |
| Pop Culture | C | C1 to C30 |
| Hot Takes | H | H1 to H30 |
| Lens cards | L | L1 to L96 |

Three categories start with S, and two with P, so three letters come from the second word: M for Media, P for Pleasures, C for Culture. That leaves L free for Lens.

In the repo's `cards.json`, each category now has `"letter"`, each card has `"code"`, and the Lens deck has `"letter": "L"` with a `"code"` on each card.

## What the design session needs to do

1. **`claude/rulebook-notes.md`**: record both decisions, dated 2026-12-28, with Nick's reasons above and the exact wording. Record the readings listed under "Calls that weren't Nick's" so they can be found later.
2. **`claude/playtest-notes.md`**: record that the first games with people were played over Christmas 2026, and the two findings. Until now this file only held simulations.
3. **`claude/project-notes.md`**: add the two new parts to the parts list (Judge's pad and pen, one-minute timer), and note that the box and tray have no place for them yet.
4. **`claude/card-print-build.py`**: print the code on every card in place of the three-digit number, top right. Take the letter from the table above and drop the leading zeros. The number was a 4.5pt check mark nobody had to read. The code has to be read across a table and copied onto a pad, so it needs a real size and weight: decide one with Nick, and check it against the corner tab on the longest category name. Lens cards get their code the same way. Then check the generator against the repo's `cards.json` again (same counts, same order, same codes).
5. **`claude/card-review.md`**: update it if it describes the card number as having no role in play.
6. **The printed rulebook** (`printed-rulebook.pdf` and its source): lay the new wording out. Steps 4 and 5 are longer, step 4 has a second note, and the parts table has two more rows, all on one letter sheet folded in quarters. The pad and the timer probably want pictographs like the other steps have.
7. **The box and tray**: the next version needs somewhere for the pad, the pen, and the timer. The "Print plan" doc is the December print queue and was left as it is.
8. **The simulations**: nothing to do. Scoring didn't change.

## Decisions waiting on Nick

- **What the Judge's pad is.** The rules only say "the Judge's pad", so either works. The digital session's suggestion: a card-sized dry-erase board with six numbered lines (1 lowest to 6 highest) and a fine marker, because it never runs out, wipes at Reset, and passes around with the heart token. The alternative is a paper pad of tear-off slips with a pencil.
- **Whether Head to Head uses the pad.** Its Judge ranks 5 cards and then counts right spots twice, so the pad would help there too. Nick only raised it for bigger groups, so the rules don't mention it for Head to Head yet, and the parts table says "Standard, Team Play".
- **What the timer is.** A one-minute sand timer in the box, or just a phone. The rules say "the one-minute timer".

## Calls that weren't Nick's

Nick asked for these changes but left the details open. The digital session picked, and told him so:

- **One minute.** He offered "30 seconds or a minute or whatever number you think is right". One minute is long enough to move 6 cards, and it's the common sand-timer size.
- **At zero the row stays as it is.** His words were that the players "come to a consensus". A hard stop is the short version, and it matches the rule that a tied vote leaves the card where it is.
- **The Judge runs the timer.** The steps are addressed to the Judge, who isn't in the discussion.
- **The letters**, and L for Lens.
- **The pad passes with the heart token**, and is named in Setup and Reset.

## Out of date, and left alone

- `design/printed-rulebook.pdf` and `design/printed-rulebook-both-sides.png` in the handoff package: the rulebook as printed in December.
- `design/card-samples.html` and `.png`: the cards as printed, with three-digit numbers.
- The "Rulebook draft" page (https://claude.ai/artifact/QcwHz42w5AxQWcpCLWwBHc) and the "Play-test" prototype (https://claude.ai/artifact/5hF1i3FtWUkUgCD3cdAEqq): both were already superseded, by the rulebook doc and by the web version.
