import {
  Ban,
  Bell,
  CircleCheck,
  FilePlus2,
  Lock,
  MessageSquare,
  RotateCcw,
  Tags,
  UserCheck,
  Wrench,
} from 'lucide-react';

/**
 * Présentation de chaque type de notification (enum NotificationType du notification-service) :
 * icône, libellé court (lecteurs d'écran, infobulle) et teinte. Type inconnu → présentation par défaut.
 * Les teintes de palette brute ont leur paire dark: (règle de l'identité visuelle).
 */
const TYPES = {
  CLAIM_CREATED: { Icon: FilePlus2, label: 'Réclamation enregistrée', tone: 'bg-accent-soft text-accent-soft-fg' },
  CLAIM_CLASSIFIED: { Icon: Tags, label: 'Réclamation classée', tone: 'bg-violet-50 text-violet-700 dark:bg-violet-400/10 dark:text-violet-300' },
  CLAIM_ASSIGNED: { Icon: UserCheck, label: 'Affectation', tone: 'bg-sky-50 text-sky-700 dark:bg-sky-400/10 dark:text-sky-300' },
  CLAIM_IN_PROGRESS: { Icon: Wrench, label: 'Prise en charge', tone: 'bg-amber-50 text-amber-800 dark:bg-amber-400/10 dark:text-amber-300' },
  CLAIM_RESOLVED: { Icon: CircleCheck, label: 'Réclamation résolue', tone: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300' },
  CLAIM_CLOSED: { Icon: Lock, label: 'Réclamation clôturée', tone: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-400/10 dark:text-zinc-300' },
  CLAIM_REOPENED: { Icon: RotateCcw, label: 'Réclamation rouverte', tone: 'bg-orange-50 text-orange-700 dark:bg-orange-400/10 dark:text-orange-300' },
  CLAIM_REJECTED: { Icon: Ban, label: 'Réclamation rejetée', tone: 'bg-danger-soft text-danger' },
  NEW_COMMENT: { Icon: MessageSquare, label: 'Nouveau commentaire', tone: 'bg-accent-soft text-accent-soft-fg' },
};

const DEFAULT_TYPE = { Icon: Bell, label: 'Notification', tone: 'bg-surface-2 text-fg-muted' };

export function notificationTypeOf(type) {
  return TYPES[type] ?? DEFAULT_TYPE;
}

/** Pastille de la cloche : 0 → rien, 1 à 9 → le nombre, au-delà → « 9+ ». */
export function badgeLabel(count) {
  if (!count || count < 1) return null;
  return count > 9 ? '9+' : String(count);
}

/** « 3 non lues », « 1 non lue », « aucune non lue ». */
export function unreadLabel(count) {
  if (!count) return 'aucune non lue';
  return `${count} non lue${count > 1 ? 's' : ''}`;
}
