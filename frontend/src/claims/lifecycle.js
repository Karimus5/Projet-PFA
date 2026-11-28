import { LIFECYCLE, isOpen } from './claimRules';

/**
 * Position d'une réclamation dans son cycle de vie (Nouvelle → … → Clôturée), déduite du statut
 * et de l'historique (BF8). Le rejet est traité à part : il interrompt le cycle après « Nouvelle ».
 *
 * Renvoie { rejected, steps: [{ status, state: 'done' | 'current' | 'upcoming', reachedAt }] }
 * - reachedAt = dernière date à laquelle l'historique a fait entrer la réclamation dans ce statut ;
 * - une réouverture (Résolue → En cours) remet Résolue en « à venir ».
 */
export function lifecycleOf(claim) {
  const history = claim?.history ?? [];
  const lastReached = (status) => {
    for (let i = history.length - 1; i >= 0; i -= 1) {
      if (history[i].newStatus === status) return history[i].changedAt;
    }
    return status === 'NEW' ? claim?.createdAt ?? null : null;
  };

  const rejected = claim?.status === 'REJECTED';
  const currentIndex = rejected ? 0 : LIFECYCLE.indexOf(claim?.status);
  const steps = LIFECYCLE.map((status, index) => {
    let state = 'upcoming';
    if (rejected) state = index === 0 ? 'done' : 'upcoming';
    else if (index < currentIndex) state = 'done';
    else if (index === currentIndex) state = status === 'CLOSED' ? 'done' : 'current';
    return { status, state, reachedAt: state === 'upcoming' ? null : lastReached(status) };
  });
  return { rejected, rejectedAt: rejected ? lastReached('REJECTED') : null, steps };
}

/**
 * Âge affichable : { label: 'ouverte depuis' | 'clôturée après' | 'rejetée après', from, to }.
 * Ouverte : de la création à maintenant ; terminée : de la création à la date d'entrée dans le
 * statut final (lue dans l'historique ; à défaut, dernière mise à jour).
 */
export function ageOf(claim, now = new Date()) {
  if (!claim) return null;
  if (isOpen(claim.status)) return { label: 'Ouverte depuis', from: claim.createdAt, to: now };
  const end = [...(claim.history ?? [])].reverse().find((h) => h.newStatus === claim.status)?.changedAt ?? claim.updatedAt;
  return { label: claim.status === 'CLOSED' ? 'Clôturée après' : 'Rejetée après', from: claim.createdAt, to: new Date(end) };
}
