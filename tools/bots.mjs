// Stand-in players for trying the game on your own. They join a game (or take their seats back
// in one already running) and do everything a player or Judge must do, choosing at random.
//
//   node tools/bots.mjs CODE Ana,Ben,Cy --delay 2500 --no-next --no-guess
//
// --delay N     wait N ms before each move (default 30; --slow is 1200)
// --no-next     bot Judges leave "next round" to you (the host can always tap it)
// --no-guess    bots leave the table's guess to you. They still say "time's up" when its timer runs out,
//               as every phone does, so a guess nobody locks closes by itself.
// --host        the first bot hosts: it makes the game if there isn't one, picks the first Judge and
//               starts once --expect N players are in. Without --host the game must already be there
//               (start it in the browser): a link alone no longer makes a game.
// --bots N      with --host: the host also seats N of the game's own bots ("Add a bot") before it starts.
//               Those play on the server. Here a stand-in covers what they leave to people: the host taps
//               "next round" for a bot Judge, and the first stand-in guessing settles the table's guess.
// --stay        keep running after the game ends
// WS_URL        the server to play on (default ws://localhost:8787); TIMEOUT_MS, how long to run (default 60000)
// SITE_PASSWORD the site's shared password, when the server wants one
const [code, namesArg, ...flags] = process.argv.slice(2);
const names = namesArg.split(',');
const isHostRun = flags.includes('--host');
const expectIdx = flags.indexOf('--expect');
const expect = expectIdx >= 0 ? Number(flags[expectIdx + 1]) : names.length;
const delayIdx = flags.indexOf('--delay'); const delay = delayIdx >= 0 ? Number(flags[delayIdx + 1]) : flags.includes('--slow') ? 1200 : 30;
const noNext = flags.includes('--no-next'); const noGuess = flags.includes('--no-guess');
const botsIdx = flags.indexOf('--bots'); const gameBots = botsIdx >= 0 ? Number(flags[botsIdx + 1]) : 0;
const quiet = flags.includes('--quiet');
const stopAtFinish = !flags.includes('--stay');
const URL_ = process.env.WS_URL ?? 'ws://localhost:8787';
const KEY = process.env.SITE_PASSWORD ? `&key=${encodeURIComponent(process.env.SITE_PASSWORD)}` : '';
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
let finished = 0; const errors = [];
function bot(name, idx) {
  const ws = new WebSocket(`${URL_}?code=${code}${KEY}`);
  let me = null; let lastKey = ''; let latest = null; let timedRound = -1;
  const send = (m) => ws.send(JSON.stringify(m));
  const act = (command) => setTimeout(() => send({ action: 'act', code, command }), delay);
  let asked = false;
  // Like the web page, bots say `v: 2`, so the server only opens a game somebody asked for. With
  // --host the first bot asks for it (`create`), and the others say hello again until it is there.
  let create = isHostRun && idx === 0; let tries = 0;
  const hello = () => send(create ? { action: 'hello', code, v: 2, create: true } : { action: 'hello', code, v: 2 });
  ws.addEventListener('open', hello);
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'welcome') { me = m.playerId; return; }
    // The code already has a game (a second run, to take the seats back): open that one.
    if (m.type === 'codeTaken') { create = false; hello(); return; }
    if (m.type === 'noGame') {
      if (isHostRun && ++tries <= 40) { setTimeout(hello, 150); return; }
      console.log(`NO GAME with the code ${code}. Start one in the browser first, or pass --host and the first bot makes it.`); process.exit(1);
    }
    if (m.type === 'error') { errors.push(`${name}: ${m.message}`); if (!quiet) console.log(`[${name}] ERROR ${m.message}`); return; }
    if (m.type !== 'view') return;
    const v = m.view; latest = v;
    // The table's timer. The server has nothing that wakes it when the time runs out, so, like a phone, each
    // stand-in tells it. The wait is counted on the server's clock (`now` on the view), not this machine's.
    const timed = v.you && v.status === 'playing' && v.play && v.play.mode !== 'h2h' ? v.play.round : null;
    if (timed && timed.phase === 'guess' && typeof timed.guessEndsAt === 'number' && timedRound !== timed.index) {
      timedRound = timed.index;
      setTimeout(() => {
        const now = latest?.play?.round;
        if (latest?.status === 'playing' && now?.index === timed.index && now.phase === 'guess' && ws.readyState === WebSocket.OPEN) send({ action: 'act', code, command: { type: 'timeUp' } });
      }, Math.max(0, timed.guessEndsAt - (m.now ?? Date.now())) + 50);
    }
    if (!v.you) { if (asked) return; asked = true; const mine = v.players.find((pl) => pl.name === name); setTimeout(() => send(mine ? { action: 'claim', code, playerId: mine.id } : { action: 'join', code, name }), 50 + idx * 120); return; }
    const rr = v.play?.round; const yy = v.play?.you; const key = v.status === 'lobby' ? ['lobby', v.players.length, v.lobby.firstJudge, v.lobby.startBlockedBy].join(':') : [v.status, rr?.index, rr?.phase, (rr?.revealedOrder ?? []).filter((c) => c !== null).length, yy?.picks ? 1 : 0, yy?.canMulligan ? 1 : 0, rr?.guessLocked ? 1 : 0].join(':');
    if (key === lastKey) return; lastKey = key;
    // One of the game's own bots: it has no phone, and the server moves it.
    const isGameBot = (id) => v.players.find((pl) => pl.id === id)?.bot === true;
    if (v.status === 'lobby') {
      const seated = v.players.filter((pl) => pl.bot === true).length;
      if (isHostRun && v.you.isHost && v.players.length - seated >= expect) {
        if (seated < gameBots) return act({ type: 'addBot' });
        if (!v.lobby.firstJudge) return act({ type: 'setFirstJudge', playerId: v.players[0].id });
        if (!v.lobby.startBlockedBy) return act({ type: 'start' });
      }
      return;
    }
    if (v.status === 'finished') {
      if (idx === 0 && !quiet) console.log('FINISHED', JSON.stringify(v.play.mode === 'h2h' ? { scores: v.play.scores, result: v.play.result, rounds: v.play.round.index + 1 } : { seats: v.play.seats.map((s) => [s.name, s.score]), winners: v.play.winners, rounds: v.play.round.index + 1, tiebreak: v.play.round.tiebreak }));
      finished++; if (stopAtFinish) ws.close(); return;
    }
    const p = v.play; const r = p.round;
    if (p.mode === 'h2h') {
      const role = p.you.role;
      if (role === 'judge') {
        if (r.phase === 'lens') return act({ type: 'chooseLens', lens: r.lensOptions[0] });
        if (r.phase === 'lock') return act({ type: 'lock', order: shuffle(r.cards) });
        if (r.phase === 'reveal') return act({ type: 'reveal', all: true });
        if (r.phase === 'scored') return noNext ? undefined : act({ type: 'nextRound' });
      } else if (role === 'guesser') {
        if (r.phase === 'guess') { send({ action: 'act', code, command: { type: 'setGuess', order: shuffle(r.cards) } }); return act({ type: 'submitGuess' }); }
        if (r.phase === 'second') return act({ type: 'submitGuess' });
      }
      // a bot Judge leaves "next round" to a person: the host
      if (r.phase === 'scored' && role !== 'judge' && v.you.isHost && isGameBot(r.judge) && !noNext) return act({ type: 'nextRound' });
      return;
    }
    const y = p.you;
    // a seat's lead is its first member who is a person: the game's own bots leave a team's plays to them
    const lead = (seat) => p.seats[seat].members.find((id) => !isGameBot(id)) ?? p.seats[seat].members[0];
    if (r.phase === 'scored' && y.role !== 'judge' && v.you.isHost && isGameBot(r.judgePlayer) && !noNext) return act({ type: 'nextRound' });
    if (y.role === 'judge') {
      if (r.phase === 'flip') return act({ type: 'flip' });
      if (r.phase === 'lens') return act({ type: 'chooseLens', lens: r.lensOptions[0] });
      if (r.phase === 'lock') return act({ type: 'lock', order: shuffle(r.row) });
      if (r.phase === 'reveal') return act({ type: 'reveal', all: Math.random() < 0.5 });
      if (r.phase === 'scored') return noNext ? undefined : act({ type: 'nextRound' });
    } else if (y.role === 'player') {
      if (r.phase === 'pick' && !y.picks) {
        // only the first member of a team acts for it
        const seat = p.seats[y.seat]; const first = lead(y.seat); if (first !== v.you.id && seat.members.some((id) => v.players.find((pl) => pl.id === id)?.connected && id === first)) return;
        if (y.canMulligan && Math.random() < 0.15) { send({ action: 'act', code, command: { type: 'mulligan' } }); return; }
        return act({ type: 'pick', cards: shuffle(y.hand).slice(0, r.cardsEach) });
      }
      if (r.phase === 'lock' && y.canDoubleDown && Math.random() < 0.2 && lead(y.seat) === v.you.id) return act({ type: 'doubleDown' });
      if (r.phase === 'guess' && !r.guessLocked && !noGuess) {
        // the first playing seat's first member settles the table's guess (the first with a person in it, if the game has bots)
        const settles = r.playingSeats.find((seat) => p.seats[seat].members.some((id) => !isGameBot(id)));
        if (settles === y.seat && lead(y.seat) === v.you.id) { send({ action: 'act', code, command: { type: 'setGuess', order: shuffle(r.row) } }); return act({ type: 'submitGuess' }); }
      }
    }
  });
  ws.addEventListener('close', () => {});
}
names.forEach(bot);
if (stopAtFinish) {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (finished >= names.length) { console.log(`OK all ${names.length} bots saw the finish; refused commands: ${errors.length}`); if (errors.length) console.log([...new Set(errors)].slice(0, 10).join('\n')); clearInterval(iv); process.exit(0); }
    if (Date.now() - t0 > Number(process.env.TIMEOUT_MS ?? 60000)) { console.log(`TIMEOUT finished=${finished}/${names.length}; errors: ${[...new Set(errors)].slice(0, 10).join(' | ')}`); process.exit(1); }
  }, 200);
}
