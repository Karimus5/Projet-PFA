import { Bell, CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

const ToastContext = createContext(null);

/** Durée d'affichage des toasts de succès / d'information. Les erreurs restent jusqu'à fermeture. */
export const TOAST_DURATION = 5000;
const MAX_TOASTS = 4;
export const MAX_NOTIFICATION_TOASTS = 3;

const STYLES = {
  success: { Icon: CircleCheck, icon: 'text-success', bar: 'bg-success' },
  error: { Icon: CircleAlert, icon: 'text-danger', bar: 'bg-danger' },
  info: { Icon: Info, icon: 'text-info', bar: 'bg-info' },
  notification: { Icon: Bell, icon: 'text-accent', bar: 'bg-accent' },
};

function ToastItem({ toast, onClose }) {
  const { Icon, icon, bar } = STYLES[toast.type] ?? STYLES.info;
  useEffect(() => {
    if (toast.type === 'error') return undefined;
    const timer = setTimeout(() => onClose(toast.id), TOAST_DURATION);
    return () => clearTimeout(timer);
  }, [toast, onClose]);

  return (
    <li className="pointer-events-auto relative flex w-full animate-toast-in items-start gap-3 overflow-hidden rounded-lg border border-line bg-surface py-3 pl-4 pr-3 shadow-overlay">
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${bar}`} />
      <Icon aria-hidden="true" className={`mt-0.5 size-[1.125rem] shrink-0 ${icon}`} />
      {/* Erreur : role="alert" (annoncée immédiatement) ; sinon role="status" (poli). */}
      <p role={toast.type === 'error' ? 'alert' : 'status'} className="min-w-0 flex-1 text-sm text-fg">{toast.text}</p>
      <button
        type="button"
        onClick={() => onClose(toast.id)}
        aria-label="Fermer la notification"
        className="-m-1 rounded p-1 text-fg-subtle hover:bg-surface-2 hover:text-fg"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </li>
  );
}

/**
 * Retours d'action éphémères (« toasts ») en bas à droite, à la place des bandeaux.
 * useToast() → { success(text), error(text), info(text), notify(text), dismissAll() }.
 * Les erreurs restent affichées jusqu'à ce que l'utilisateur les ferme (temps de lecture).
 * notify : arrivée d'une notification (discret, role="status") ; jamais plus de
 * MAX_NOTIFICATION_TOASTS à la fois, les plus anciennes cèdent la place.
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(1);

  const close = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const push = useCallback((type, text) => {
    if (!text) return;
    const id = nextId.current++;
    setToasts((list) => {
      let next = [...list.filter((t) => t.text !== text), { id, type, text }];
      if (type === 'notification') {
        const extra = next.filter((t) => t.type === 'notification').length - MAX_NOTIFICATION_TOASTS;
        if (extra > 0) {
          const dropped = new Set(next.filter((t) => t.type === 'notification').slice(0, extra).map((t) => t.id));
          next = next.filter((t) => !dropped.has(t.id));
        }
      }
      return next.slice(-MAX_TOASTS);
    });
  }, []);

  const api = useMemo(() => ({
    success: (text) => push('success', text),
    error: (text) => push('error', text),
    info: (text) => push('info', text),
    notify: (text) => push('notification', text),
    dismissAll: () => setToasts([]),
  }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-label="Messages" role="region" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 sm:left-auto sm:right-6 sm:bottom-6 sm:w-96">
        <ol className="flex flex-col gap-2">
          {toasts.map((toast) => <ToastItem key={toast.id} toast={toast} onClose={close} />)}
        </ol>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast doit être utilisé à l’intérieur de <ToastProvider>.');
  return context;
}
