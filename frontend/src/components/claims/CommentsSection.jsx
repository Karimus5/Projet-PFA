import { Lock, MessageSquare, Send } from 'lucide-react';
import { useState } from 'react';
import { claimsApi } from '../../api/claimsApi';
import { canSeeInternalComments, isOpen, visibleComments } from '../../claims/claimRules';
import { formatDateTime } from '../../utils/format';
import { validateComment } from '../../utils/validation';
import { Spinner } from '../PageLoader';
import TextAreaField from '../TextAreaField';
import { AuthorAvatar, authorLabel } from './HistoryTimeline';

/**
 * Commentaires (BF13). Les commentaires internes (agents et admins) sont mis en évidence ; un client
 * ne les reçoit pas du serveur et, par sécurité, ils sont aussi filtrés ici.
 */
export default function CommentsSection({ claim, user, onPerform }) {
  const comments = visibleComments(claim.comments, user);
  const staff = canSeeInternalComments(user);

  return (
    <section className="card" aria-labelledby="commentaires-titre">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="commentaires-titre" className="card-title flex items-center gap-2">
          <MessageSquare aria-hidden="true" className="size-4 text-fg-subtle" />
          Échanges <span className="font-mono text-xs font-normal text-fg-subtle">({comments.length})</span>
        </h2>
        {staff && (
          <p className="text-xs text-fg-subtle">
            Les messages <strong className="font-medium text-fg-muted">internes</strong> ne sont jamais visibles par le client.
          </p>
        )}
      </div>

      {comments.length === 0 ? (
        <p className="mt-4 rounded-md border border-dashed border-line px-4 py-6 text-center text-sm text-fg-subtle">
          Aucun commentaire pour le moment.
        </p>
      ) : (
        <ul className="mt-5 space-y-4" aria-label="Liste des commentaires">
          {comments.map((comment) => (
            <li
              key={comment.id}
              data-testid={comment.internal ? 'commentaire-interne' : 'commentaire-public'}
              className="flex gap-3"
            >
              <AuthorAvatar entry={comment} currentUser={user} size="md" />
              <div
                className={`min-w-0 flex-1 rounded-lg border px-4 py-3 ${
                  comment.internal ? 'border-amber-300/70 bg-warning-soft dark:border-amber-400/25' : 'border-line bg-surface-2'
                }`}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="text-sm font-medium text-fg">{authorLabel(comment, user)}</span>
                  <time dateTime={comment.createdAt} className="font-mono text-[0.6875rem] text-fg-subtle">{formatDateTime(comment.createdAt)}</time>
                  {comment.internal ? (
                    <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-amber-400/50 px-2 py-0.5 font-medium text-amber-800 dark:text-amber-200">
                      <Lock aria-hidden="true" className="size-3" />
                      Interne
                    </span>
                  ) : (
                    staff && <span className="ml-auto rounded-full border border-line-strong px-2 py-0.5 font-medium text-fg-muted">Public</span>
                  )}
                </div>
                <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-fg">{comment.content}</p>
              </div>
            </li>
          ))}
        </ul>
      )}

      {isOpen(claim.status) ? (
        <CommentForm claimId={claim.id} staff={staff} onPerform={onPerform} />
      ) : (
        <p className="mt-5 border-t border-line pt-4 text-sm text-fg-subtle">Réclamation terminée : il n'est plus possible de commenter.</p>
      )}
    </section>
  );
}

function CommentForm({ claimId, staff, onPerform }) {
  const [content, setContent] = useState('');
  const [internal, setInternal] = useState(false);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    const validation = validateComment(content);
    setError(validation);
    if (validation) return;
    setSaving(true);
    const err = await onPerform(
      () => claimsApi.addComment(claimId, content.trim(), staff && internal),
      staff && internal ? 'Commentaire interne ajouté.' : 'Commentaire ajouté.',
    );
    setSaving(false);
    if (err) {
      setError(err.fieldErrors?.content ?? null);
    } else {
      setContent('');
      setInternal(false);
    }
  }

  return (
    <form className="mt-5 space-y-3 border-t border-line pt-4" onSubmit={handleSubmit} noValidate>
      <TextAreaField
        id="nouveau-commentaire"
        label={staff ? 'Nouveau commentaire' : 'Votre message'}
        rows={3}
        maxLength={2000}
        value={content}
        onChange={(e) => setContent(e.target.value)}
        error={error}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        {staff ? (
          <label className="flex items-center gap-2 text-sm text-fg">
            <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
            <Lock aria-hidden="true" className="size-3.5 text-fg-subtle" />
            Commentaire interne (invisible pour le client)
          </label>
        ) : (
          <span />
        )}
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? <Spinner className="h-4 w-4" /> : <Send aria-hidden="true" />}
          Envoyer le commentaire
        </button>
      </div>
    </form>
  );
}
