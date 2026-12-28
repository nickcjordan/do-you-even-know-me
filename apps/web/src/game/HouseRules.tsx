// House rules on screen.
//
// - HouseRules: the lobby's box. Everyone sees which numbers aren't the printed ones. The host
//   also gets a stepper for each number this game uses, closed until they open it.
// - HouseRulesList: the same list for a game under way or over. It draws nothing for a game
//   on the printed rules.
// - HouseRuleNote: goes beside a printed rule that names a number this game has changed. The
//   rule's own words are never touched.

import { DEFAULT_RULES } from '@dykm/engine';
import type { GameView, Rules, RulesPatch } from '@dykm/engine';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Box } from '../components/Box';
import { Icon } from '../components/Icon';
import type { GameActions } from './helpers';
import { isHost, plural } from './helpers';
import {
  changedElsewhere,
  changedRules,
  houseRuleLine,
  houseRuleNote,
  houseRules,
  mergePatches,
  ruleNow,
  rulePrinted,
  sameRules,
  settingOf,
  stepRule,
  usesHouseRules,
  verdictCaveat,
  widestShown,
} from './houseRuleNumbers';
import type { HouseRule, QuotedRule } from './houseRuleNumbers';
import '../styles/house-rules.css';

/** Taps on a stepper are sent together once they stop for this long. */
const SEND_AFTER_MS = 400;
/** If the server hasn't agreed with what the steppers show in this long, show what it has. */
const SETTLE_MS = 3000;

/** Whether this game's verdict table is in play: Head to Head, scored Together. */
function readsVerdict(view: GameView): boolean {
  if (view.play) return view.play.mode === 'h2h' && view.play.scoring === 'together';
  return view.lobby.mode === 'h2h' && view.lobby.options.h2hScoring === 'together';
}

// ---------------------------------------------------------------------------
// What differs, for everyone
// ---------------------------------------------------------------------------

function ChangedList({ rules }: { rules: HouseRule[] }) {
  return (
    <ul className="house-list">
      {rules.map((rule) => (
        <li key={rule.id} className="house-list__row">
          <span className="strong">{ruleNow(rule)}</span> <span className="house-list__printed">({rulePrinted(rule)})</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * For a game under way or over: the numbers that aren't the printed ones, or nothing at all
 * when the game is on the printed rules.
 */
export function HouseRulesList({ view }: { view: GameView }) {
  const changed = changedRules(view.rules, settingOf(view));
  if (changed.length === 0) return null;
  const caveat = readsVerdict(view) ? verdictCaveat(view.rules) : null;
  return (
    <section className="house-rules-list" aria-label="House rules">
      <h3 className="label house-rules-list__head">
        <Icon name="list" size={14} strokeWidth={2.4} />
        House rules in this game
      </h3>
      <ChangedList rules={changed} />
      {caveat ? <p className="small">{caveat}</p> : null}
    </section>
  );
}

interface HouseRuleNoteProps {
  view: GameView;
  about: QuotedRule;
}

/** Beside a printed rule: what this game does differently. Nothing when it's as printed. */
export function HouseRuleNote({ view, about }: HouseRuleNoteProps) {
  const play = view.play;
  const cardsEach = play && play.mode !== 'h2h' ? play.round.cardsEach : undefined;
  const note = houseRuleNote(view.rules, about, cardsEach);
  if (note === null) return null;
  return (
    <p className="house-note">
      <strong>House rule.</strong> {note}
    </p>
  );
}

// ---------------------------------------------------------------------------
// The lobby's box
// ---------------------------------------------------------------------------

interface HouseRulesProps {
  view: GameView;
  actions: GameActions;
}

export function HouseRules({ view, actions }: HouseRulesProps) {
  const host = isHost(view);
  const [open, setOpen] = useState(false);
  const editorId = useId();
  const setting = settingOf(view);
  const changed = changedRules(view.rules, setting);
  const elsewhere = changedElsewhere(view.rules, setting);

  // Nothing to say to a player when the game is on the printed rules.
  if (!host && changed.length === 0 && elsewhere.length === 0) return null;

  const caveat = readsVerdict(view) ? verdictCaveat(view.rules) : null;

  return (
    <Box tab="House rules" icon="list">
      {changed.length > 0 ? (
        <>
          <p>This game isn’t using the printed rules:</p>
          <ChangedList rules={changed} />
          {caveat ? <p className="small">{caveat}</p> : null}
        </>
      ) : (
        <p>
          {elsewhere.length > 0
            ? 'With these players and options, this game plays by the printed rules.'
            : 'This game uses the printed rules.'}
        </p>
      )}
      {elsewhere.length > 0 ? (
        <p className="small">
          Also changed, but not in use with these players and options:{' '}
          {elsewhere.map((rule) => houseRuleLine(rule, true)).join('; ')}.
        </p>
      ) : null}
      {host ? (
        <>
          <button
            type="button"
            className="btn btn--secondary btn--wide"
            aria-expanded={open}
            aria-controls={editorId}
            onClick={() => setOpen(!open)}
          >
            Change the numbers
            <Icon name={open ? 'up' : 'down'} size={18} strokeWidth={2.4} />
          </button>
          {open ? <Editor id={editorId} view={view} actions={actions} /> : null}
        </>
      ) : null}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// The host's steppers
// ---------------------------------------------------------------------------

interface EditorProps extends HouseRulesProps {
  id: string;
}

function Editor({ id, view, actions }: EditorProps) {
  // What the steppers show: the server's rules, with the host's taps laid over them until the
  // server has caught up. A tap shows at once; the changes go out together when the taps stop.
  const [draft, setDraft] = useState<Rules | null>(null);
  const [blocked, setBlocked] = useState<{ id: string; why: string } | null>(null);
  const unsent = useRef<RulesPatch | null>(null);
  const sendTimer = useRef<number | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const act = useRef(actions.act);
  act.current = actions.act;

  const send = useCallback(() => {
    window.clearTimeout(sendTimer.current);
    if (unsent.current === null) return;
    act.current({ type: 'setRules', rules: unsent.current });
    unsent.current = null;
  }, []);

  // A tap anywhere else (on "Start the game", say) sends what is waiting first. So does
  // closing the steppers.
  useEffect(() => {
    function onDown(event: PointerEvent) {
      if (!(event.target instanceof Node) || !root.current?.contains(event.target)) send();
    }
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      send();
    };
  }, [send]);

  // The server agrees, so its rules are the ones to show again.
  useEffect(() => {
    if (draft !== null && unsent.current === null && sameRules(draft, view.rules)) setDraft(null);
  }, [draft, view.rules]);

  // Or it never did (a change was refused, or lost on the way): stop showing what isn't so.
  useEffect(() => {
    if (draft === null) return;
    const timer = window.setTimeout(() => setDraft(null), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const rules = draft ?? view.rules;
  const setting = settingOf(view);
  const list = houseRules(rules, setting);

  function tap(rule: HouseRule, direction: -1 | 1) {
    const step = stepRule(rules, rule, direction);
    if (!step.ok) {
      if (step.why !== null) setBlocked({ id: rule.id, why: step.why });
      return;
    }
    setBlocked(null);
    setDraft(step.rules);
    unsent.current = mergePatches(unsent.current, step.patch);
    window.clearTimeout(sendTimer.current);
    sendTimer.current = window.setTimeout(send, SEND_AFTER_MS);
  }

  function reset() {
    window.clearTimeout(sendTimer.current);
    unsent.current = null;
    setBlocked(null);
    setDraft(DEFAULT_RULES);
    actions.act({ type: 'resetRules' });
  }

  return (
    <div className="house-editor" id={id} ref={root}>
      {list.length === 0 ? (
        <p className="small">Which numbers there are depends on how many are playing. Get at least 2 players in first.</p>
      ) : (
        <>
          <p className="small">
            These are for this game, with {plural(setting.count, 'player')}. Everyone sees what you change.
          </p>
          <ul className="steppers">
            {list.map((rule) => (
              <Stepper
                key={rule.id}
                rule={rule}
                down={stepRule(rules, rule, -1).ok}
                up={stepRule(rules, rule, 1).ok}
                why={blocked?.id === rule.id ? blocked.why : null}
                onTap={(direction) => tap(rule, direction)}
              />
            ))}
          </ul>
        </>
      )}
      <button type="button" className="btn btn--quiet btn--small" disabled={!usesHouseRules(rules)} onClick={reset}>
        Back to the printed rules
      </button>
    </div>
  );
}

interface StepperProps {
  rule: HouseRule;
  /** Whether the number can go down, and up, right now. */
  down: boolean;
  up: boolean;
  /** Why the last tap on this number did nothing, if it didn't. */
  why: string | null;
  onTap: (direction: -1 | 1) => void;
}

/** One number: its name, what it does, and a minus and a plus with the number between them. */
function Stepper({ rule, down, up, why, onTap }: StepperProps) {
  const labelId = useId();
  const { min, max } = rule.limit;
  const changed = rule.value !== rule.printed;
  return (
    <li className="stepper">
      <span className="strong" id={labelId}>
        {rule.label}
      </span>
      <div className="stepper__control" role="group" aria-labelledby={labelId}>
        <StepButton
          sign="minus"
          label={`${rule.label}: fewer`}
          // At the end of the number's own range there is nothing to explain, so it's simply off.
          // Short of that it stays tappable, and a tap says why it can't move.
          off={!down}
          dead={rule.value <= min}
          onTap={() => onTap(-1)}
        />
        <output
          className="stepper__value"
          // Room for the longest this number is ever shown, so the buttons don't move as it steps.
          style={{ minWidth: `${widestShown(rule)}ch` }}
          aria-live="polite"
          aria-label={`${rule.label}: ${rule.show(rule.value)}`}
        >
          {rule.show(rule.value)}
        </output>
        <StepButton sign="plus" label={`${rule.label}: more`} off={!up} dead={rule.value >= max} onTap={() => onTap(1)} />
      </div>
      <p className="small stepper__about">
        {rule.hint} From {rule.show(min)} to {rule.show(max)}.
      </p>
      {changed ? <p className="stepper__printed">Printed rules: {rule.show(rule.printed)}</p> : null}
      {why ? (
        <p className="small stepper__why" role="status">
          {why}
        </p>
      ) : null}
    </li>
  );
}

interface StepButtonProps {
  sign: 'minus' | 'plus';
  label: string;
  /** It won't change the number. */
  off: boolean;
  /** It can't: the number is at the end of its range. */
  dead: boolean;
  onTap: () => void;
}

function StepButton({ sign, label, off, dead, onTap }: StepButtonProps) {
  return (
    <button
      type="button"
      className={`move-btn${off && !dead ? ' step-btn--off' : ''}`}
      aria-label={label}
      aria-disabled={off && !dead ? true : undefined}
      disabled={dead}
      onClick={onTap}
    >
      <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" aria-hidden="true" focusable="false">
        <path d={sign === 'minus' ? 'M6 12h12' : 'M6 12h12M12 6v12'} />
      </svg>
    </button>
  );
}
