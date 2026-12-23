// "Something broke?": a quiet link at the bottom of the Scores panel that opens a short form,
// one box and Send. The note goes to whoever looks after the site, with the player's name and
// the game's code, and nothing about the game changes (see `report` in the server's handler).
//
// How it went is always said in words: "Sent. Thanks.", or what went wrong, with the words the
// player typed still in the box.

import '../styles/report.css';

import { REPORT_NOTE_MAX } from '@dykm/engine';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Icon } from '../components/Icon';
import type { ReportResult } from './helpers';

const NOTHING_WRITTEN = 'Write a few words about what happened first.';

interface ReportProblemProps {
  report: (note: string) => Promise<ReportResult>;
  /** Start with the form open and these words in it. Only the gallery uses it. */
  draft?: string;
}

export function ReportProblem({ report, draft }: ReportProblemProps) {
  const [open, setOpen] = useState(draft !== undefined);
  const [note, setNote] = useState(draft ?? '');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const formId = useId();
  const noteId = useId();
  const hintId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  // The Scores panel can be closed while a report is on its way. Nothing is left to update then.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  function toggle() {
    setOpen(!open);
    setSent(false);
    setProblem(null);
  }

  // Opening the form puts the cursor in the box, ready to type.
  useEffect(() => {
    if (open && draft === undefined) box.current?.focus();
  }, [open, draft]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    const words = note.trim();
    if (words === '') {
      setProblem(NOTHING_WRITTEN);
      return;
    }
    setSending(true);
    setProblem(null);
    const result = await report(words);
    if (!here.current) return;
    setSending(false);
    if (result.ok) {
      setSent(true);
      setOpen(false);
      setNote('');
    } else {
      // The words stay in the box, so trying again is one tap.
      setProblem(result.message);
    }
  }

  return (
    <div className="report">
      <button type="button" className="report__link" aria-expanded={open} aria-controls={formId} onClick={toggle}>
        Something broke?
      </button>
      {sent ? (
        <p className="report__sent" role="status">
          <Icon name="check" size={18} strokeWidth={2.6} />
          Sent. Thanks.
        </p>
      ) : null}
      {open ? (
        <form className="report__form" id={formId} onSubmit={(event) => void send(event)} noValidate>
          <div className="field">
            <label className="field__label" htmlFor={noteId}>
              What happened?
            </label>
            <textarea
              ref={box}
              id={noteId}
              className="input report__note"
              rows={4}
              maxLength={REPORT_NOTE_MAX}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              aria-describedby={hintId}
              readOnly={sending}
            />
            <span className="field__hint" id={hintId}>
              It’s sent with your name and this game’s code. Up to {REPORT_NOTE_MAX} characters.
            </span>
          </div>
          {problem ? (
            <p className="report__problem" role="alert">
              <Icon name="cross" size={18} strokeWidth={2.6} />
              <span>{problem}</span>
            </p>
          ) : null}
          <div className="report__actions">
            <button type="submit" className="btn btn--small" disabled={sending}>
              {sending ? 'Sending…' : 'Send'}
            </button>
            <button type="button" className="btn btn--quiet btn--small" onClick={toggle} disabled={sending}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
