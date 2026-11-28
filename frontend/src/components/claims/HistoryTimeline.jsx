import { ArrowRight, Bot } from 'lucide-react';
import { AUTHOR_LABELS } from '../../config';
import { formatDateTime } from '../../utils/format';
import Avatar from '../ui/Avatar';
import StatusBadge from './StatusBadge';

/** Auteur affiché : « Vous » pour soi-même, sinon le rôle (le backend ne renvoie pas de nom) ; SYSTEM → « Système ». */
export function authorLabel(entry, currentUser) {
  if (isSelf(entry, currentUser)) return 'Vous';
  return AUTHOR_LABELS[entry.authorRole] ?? entry.authorRole;
}

export function isSelf(entry, currentUser) {
  return Boolean(currentUser && entry.authorId === currentUser.id && entry.authorRole === currentUser.role);
}

/** Pastille d'auteur : initiales du libellé, teinte du rôle (soi-même = accent, Système = icône). */
export function AuthorAvatar({ entry, currentUser, size = 'sm' }) {
  if (entry.authorRole === 'SYSTEM') {
    return (
      <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-soft-fg ${size === 'sm' ? 'size-7' : 'size-8'}`}>
        <Bot className="size-4" />
      </span>
    );
  }
  const self = isSelf(entry, currentUser);
  return <Avatar name={self ? currentUser.name : authorLabel(entry, currentUser)} tone={self ? 'SELF' : entry.authorRole} size={size} />;
}

/** Historique des statuts (BF8), du plus ancien au plus récent, en frise verticale. */
export default function HistoryTimeline({ history, currentUser }) {
  if (!history?.length) return <p className="text-sm text-fg-subtle">Aucun historique.</p>;
  return (
    <ol className="relative" aria-label="Historique des statuts">
      {history.map((entry, index) => {
        const last = index === history.length - 1;
        return (
          <li key={`${entry.changedAt}-${index}`} className="relative flex gap-3 pb-5 last:pb-0">
            {!last && <span aria-hidden="true" className="absolute left-3.5 top-8 bottom-0 w-px bg-line" />}
            <AuthorAvatar entry={entry} currentUser={currentUser} />
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-medium text-fg">{authorLabel(entry, currentUser)}</span>
                <time dateTime={entry.changedAt} title={formatDateTime(entry.changedAt)} className="font-mono text-[0.6875rem] text-fg-subtle">
                  {formatDateTime(entry.changedAt)}
                </time>
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {entry.oldStatus ? (
                  <>
                    <StatusBadge status={entry.oldStatus} />
                    <ArrowRight aria-label="vers" role="img" className="size-3.5 text-fg-subtle" />
                  </>
                ) : (
                  <span className="text-xs text-fg-muted">Création ·</span>
                )}
                <StatusBadge status={entry.newStatus} />
              </div>
              {entry.note && <p className="mt-1.5 text-sm text-fg-muted">{entry.note}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
