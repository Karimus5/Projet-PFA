import { TriangleAlert } from 'lucide-react';
import { createContext, useCallback, useContext, useId, useRef, useState } from 'react';
import { useFocusTrap } from './useFocusTrap';

const ConfirmContext = createContext(null);

function Dialog({ options, onClose }) {
  const panelRef = useRef(null);
  const cancelRef = useRef(null);
  const titleId = useId();
  const textId = useId();
  // Focus initial sur « Annuler » : une action destructrice n'est jamais validée par un Entrée réflexe.
  useFocusTrap(panelRef, true, { onEscape: () => onClose(false), initialFocus: cancelRef });
  const danger = options.tone !== 'default';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center">
      <div aria-hidden="true" className="absolute inset-0 animate-fade-in bg-zinc-950/55" onClick={() => onClose(false)} />
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={options.message ? textId : undefined}
        className="relative w-full max-w-md animate-pop-in rounded-lg border border-line bg-surface p-6 shadow-overlay"
      >
        <div className="flex gap-4">
          {danger && (
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-danger-soft text-danger">
              <TriangleAlert aria-hidden="true" className="size-5" />
            </span>
          )}
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-fg">{options.title}</h2>
            {options.message && <p id={textId} className="mt-1.5 text-sm text-fg-muted">{options.message}</p>}
          </div>
        </div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button ref={cancelRef} type="button" className="btn-secondary" onClick={() => onClose(false)}>
            {options.cancelLabel ?? 'Annuler'}
          </button>
          <button type="button" className={danger ? 'btn-danger' : 'btn-primary'} onClick={() => onClose(true)}>
            {options.confirmLabel ?? 'Confirmer'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Modales de confirmation accessibles, à la place de window.confirm :
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title, message, confirmLabel }))) return;
 * role="alertdialog", piège de focus, Échap et clic sur le voile = annuler, focus rendu au bouton
 * d'origine à la fermeture.
 */
export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);

  const confirm = useCallback((options) => new Promise((resolve) => {
    setRequest({ options, resolve });
  }), []);

  function close(result) {
    request?.resolve(result);
    setRequest(null);
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request && <Dialog options={request.options} onClose={close} />}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const context = useContext(ConfirmContext);
  if (!context) throw new Error('useConfirm doit être utilisé à l’intérieur de <ConfirmProvider>.');
  return context;
}
