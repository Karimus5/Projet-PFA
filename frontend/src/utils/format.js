const dateFormatter = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' });
const dateTimeFormatter = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

function parse(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(isoString) {
  const date = parse(isoString);
  return date ? dateFormatter.format(date) : '—';
}

export function formatDateTime(isoString) {
  const date = parse(isoString);
  return date ? dateTimeFormatter.format(date) : '—';
}

/** Taille lisible : 512 o, 12,3 Ko, 4,5 Mo. */
export function formatSize(bytes) {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} o`;
  const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
  if (bytes < 1024 * 1024) return `${number.format(bytes / 1024)} Ko`;
  return `${number.format(bytes / (1024 * 1024))} Mo`;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Durée écoulée lisible : « moins d’une heure », « 5 heures », « 1 jour », « 3 jours », « 2 mois ». */
export function formatDuration(fromIso, to = new Date()) {
  const from = parse(fromIso);
  if (!from) return '—';
  const ms = Math.max(0, (to instanceof Date ? to : new Date(to)).getTime() - from.getTime());
  if (ms < HOUR) return 'moins d’une heure';
  if (ms < DAY) {
    const h = Math.floor(ms / HOUR);
    return `${h} heure${h > 1 ? 's' : ''}`;
  }
  const days = Math.floor(ms / DAY);
  if (days < 60) return `${days} jour${days > 1 ? 's' : ''}`;
  const months = Math.floor(days / 30);
  return `${months} mois`;
}

const relativeFormatters = {
  long: new Intl.RelativeTimeFormat('fr-FR', { numeric: 'auto' }),
  short: new Intl.RelativeTimeFormat('fr-FR', { numeric: 'auto', style: 'short' }),
};

/**
 * Date relative : « il y a 5 minutes », « hier », « il y a 3 jours » (au-delà de 30 jours : date).
 * style 'short' : « il y a 5 min », « il y a 2 h ».
 */
export function formatRelative(isoString, now = new Date(), { style = 'long' } = {}) {
  const date = parse(isoString);
  if (!date) return '—';
  const relativeFormatter = relativeFormatters[style] ?? relativeFormatters.long;
  const diff = date.getTime() - now.getTime();
  const abs = Math.abs(diff);
  if (abs < MINUTE) return 'à l’instant';
  if (abs < HOUR) return relativeFormatter.format(Math.round(diff / MINUTE), 'minute');
  if (abs < DAY) return relativeFormatter.format(Math.round(diff / HOUR), 'hour');
  if (abs < 30 * DAY) return relativeFormatter.format(Math.round(diff / DAY), 'day');
  return formatDate(isoString);
}

/** Taux (0..1) en pourcentage lisible, une décimale : 0.875 → « 87,5 % » ; null → « — ». */
export function formatRate(value) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(Number(value) * 100)} %`;
}
