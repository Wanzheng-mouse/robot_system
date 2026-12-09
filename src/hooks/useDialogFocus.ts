import { useEffect, useRef } from 'react';

const openDialogs: HTMLElement[] = [];
const focusableSelector = [
  'a[href]', 'button:not(:disabled)', 'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)', 'textarea:not(:disabled)', 'summary', '[tabindex]'
].join(', ');

export function useDialogFocus<T extends HTMLElement>(
  open: boolean,
  onClose: () => void,
  modal = true
) {
  const dialogRef = useRef<T>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const trigger = document.activeElement;
    const controls = () => Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
      .filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0);

    openDialogs.push(dialog);
    (dialog.querySelector<HTMLElement>('[data-dialog-close]') ?? controls()[0] ?? dialog)
      .focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (openDialogs.at(-1) !== dialog || event.defaultPrevented) return;
      if (!modal && !dialog.contains(document.activeElement)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key !== 'Tab' || !modal) return;
      const items = controls();
      const first = items[0];
      const last = items.at(-1);
      const focused = document.activeElement;
      if (!first || !last || !dialog.contains(focused) || focused === dialog
        || (event.shiftKey ? focused === first : focused === last)) {
        event.preventDefault();
        (event.shiftKey ? last ?? dialog : first ?? dialog).focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const index = openDialogs.lastIndexOf(dialog);
      const wasTopmost = index === openDialogs.length - 1;
      if (index >= 0) openDialogs.splice(index, 1);
      if (!wasTopmost) return;
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
      else openDialogs.at(-1)?.focus({ preventScroll: true });
    };
  }, [open, modal]);

  return dialogRef;
}
