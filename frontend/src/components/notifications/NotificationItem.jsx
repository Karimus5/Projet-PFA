import { notificationTypeOf } from '../../notifications/notificationTypes';
import { formatDateTime, formatRelative } from '../../utils/format';

/**
 * Contenu d'une notification (panneau et page) : icône du type, texte, date relative, pastille
 * « non lue ». Le texte « Non lue » est lu par les lecteurs d'écran (la pastille est décorative).
 */
export default function NotificationContent({ notification, compact = false }) {
  const { Icon, label, tone } = notificationTypeOf(notification.type);
  const unread = !notification.read;
  return (
    <>
      <span
        aria-hidden="true"
        title={label}
        className={`flex shrink-0 items-center justify-center rounded-full ${tone} ${compact ? 'size-8' : 'size-9'}`}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="sr-only">{unread ? 'Non lue : ' : ''}{label}. </span>
        <span className={`block text-sm ${unread ? 'font-medium text-fg' : 'text-fg-muted'} ${compact ? 'line-clamp-2' : ''}`}>
          {notification.message}
        </span>
        <time
          dateTime={notification.createdAt}
          title={formatDateTime(notification.createdAt)}
          className="mt-0.5 block font-mono text-[0.6875rem] text-fg-subtle"
        >
          {formatRelative(notification.createdAt, new Date(), { style: 'short' })}
        </time>
      </span>
      <span
        aria-hidden="true"
        className={`mt-1.5 size-2 shrink-0 rounded-full ${unread ? 'bg-accent' : 'bg-transparent'}`}
      />
    </>
  );
}
