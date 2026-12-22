// A button that asks before it acts, for the steps that can't be taken back.

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

interface ConfirmButtonProps {
  /** The button itself. */
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  /** The question, e.g. "Lock in this order?" */
  title: string;
  /** What saying yes means. */
  body?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
}

export function ConfirmButton({
  children,
  className = 'btn btn--wide',
  disabled,
  title,
  body,
  confirmLabel,
  cancelLabel,
  onConfirm,
}: ConfirmButtonProps) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => setOpen(true)}>
        {children}
      </button>
      <dialog
        ref={dialogRef}
        className="confirm"
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          // A tap on the backdrop (the dialog element itself) backs out.
          if (event.target === dialogRef.current) setOpen(false);
        }}
      >
        <div className="confirm__panel">
          <h2 id={titleId} className="heading">
            {title}
          </h2>
          {body ? <div className="confirm__body">{body}</div> : null}
          <div className="confirm__actions">
            <button
              type="button"
              className="btn btn--wide"
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              {confirmLabel}
            </button>
            <button type="button" className="btn btn--wide btn--secondary" onClick={() => setOpen(false)}>
              {cancelLabel}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
