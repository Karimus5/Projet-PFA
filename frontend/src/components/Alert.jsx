import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';

const STYLES = {
  error: { box: 'border-danger/30 bg-danger-soft', icon: 'text-danger', Icon: CircleAlert },
  success: { box: 'border-success/30 bg-success-soft', icon: 'text-success', Icon: CircleCheck },
  info: { box: 'border-info/30 bg-info-soft', icon: 'text-info', Icon: Info },
};

/**
 * Message en ligne, attaché à un formulaire ou à une section (erreur de saisie, information
 * durable). Les retours d'action ponctuels passent par les toasts (ui/Toast.jsx).
 * Les erreurs sont annoncées immédiatement aux lecteurs d'écran (role="alert").
 */
export default function Alert({ type = 'info', children, onClose }) {
  if (!children) return null;
  const { box, icon, Icon } = STYLES[type] ?? STYLES.info;
  return (
    <div role={type === 'error' ? 'alert' : 'status'} className={`flex items-start gap-3 rounded-md border px-3.5 py-3 text-sm text-fg ${box}`}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${icon}`} />
      <div className="min-w-0 flex-1">{children}</div>
      {onClose && (
        <button type="button" onClick={onClose} className="-m-1 rounded p-1 text-fg-muted hover:text-fg" aria-label="Fermer le message">
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
    </div>
  );
}
