import { useLayoutEffect, useRef, type ReactNode } from 'react';

interface RaceDialogProps {
  open: boolean;
  testId: string;
  titleId: string;
  className?: string;
  onDismiss: () => void;
  children: ReactNode;
}

export function RaceDialog({ open, testId, titleId, className, onDismiss, children }: RaceDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>('[data-dialog-focus]')?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={className ? `race-dialog ${className}` : 'race-dialog'}
      aria-labelledby={titleId}
      inert={!open}
      data-testid={open ? testId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { left, top, right, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
          onDismiss();
        }
      }}
    >
      <div className="race-dialog-content">{children}</div>
    </dialog>
  );
}
