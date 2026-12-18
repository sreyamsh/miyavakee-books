// A 'are you sure?' bottom sheet for anything that overwrites or erases data. It names what is
// affected, puts the confirm button where the thumb is and starts with focus on Cancel.

import { useRef, type ReactNode } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { Button } from '../../components/Button';

export interface ConfirmSheetProps {
  open: boolean;
  title: string;
  /** what will happen, in plain words (say what is lost) */
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** a request is in flight: both buttons wait */
  busy?: boolean;
  /** 'danger' (crimson) for erasing, 'primary' for a safe-but-big change */
  tone?: 'danger' | 'primary';
}

export function ConfirmSheet({ open, title, children, confirmLabel, onConfirm, onCancel, busy = false, tone = 'danger' }: ConfirmSheetProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <BottomSheet
      open={open}
      onClose={busy ? () => undefined : onCancel}
      title={title}
      initialFocusRef={cancelRef}
      footer={
        <div className="flex flex-col gap-2">
          <Button size="lg" variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </Button>
          <Button ref={cancelRef} size="lg" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-base leading-snug text-ink">{children}</div>
    </BottomSheet>
  );
}
