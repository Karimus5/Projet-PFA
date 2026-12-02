/**
 * Période des statistiques, conservée dans l'adresse : ?periode=7j|30j|90j|perso&du=AAAA-MM-JJ&au=AAAA-MM-JJ.
 * Les jours sont ceux du navigateur ; le stats-service les interprète dans son fuseau
 * (stats.zone, Africa/Casablanca), jours inclus, sur la date de CRÉATION des réclamations.
 * Les contrôles reprennent ceux de stats-service (Period.parse, StatsQueryService.timeline) pour ne
 * jamais envoyer une période qu'il refuserait.
 */

export const PRESETS = [
  { id: '7j', label: '7 jours', days: 7 },
  { id: '30j', label: '30 jours', days: 30 },
  { id: '90j', label: '90 jours', days: 90 },
];
export const CUSTOM = 'perso';
export const DEFAULT_PRESET = '30j';

export const MIN_DATE = '2000-01-01';
export const MAX_DATE = '2100-12-31';
/** Au-delà, l'évolution passe par semaine (le stats-service limite à 366 points). */
export const MAX_DAILY_DAYS = 92;
export const MAX_POINTS = 366;

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Date locale du navigateur au format AAAA-MM-JJ. */
export function isoDay(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Jour → nombre de jours depuis l'époque (UTC : pas d'effet des changements d'heure), null si invalide. */
function dayNumber(value) {
  if (typeof value !== 'string' || !ISO.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const time = Date.UTC(y, m - 1, d);
  const check = new Date(time);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return Math.round(time / DAY_MS);
}

function fromDayNumber(n) {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

export function addDays(value, days) {
  return fromDayNumber(dayNumber(value) + days);
}

/** Jours couverts, bornes incluses. */
export function spanDays(from, to) {
  return dayNumber(to) - dayNumber(from) + 1;
}

/**
 * Valide une période personnalisée : { du?, au? } → messages par champ (objet vide = valide).
 */
export function validateCustom(from, to) {
  const errors = {};
  const check = (name, value) => {
    if (!value) errors[name] = 'Date obligatoire.';
    else if (dayNumber(value) == null) errors[name] = 'Date invalide (format JJ/MM/AAAA).';
    else if (value < MIN_DATE || value > MAX_DATE) errors[name] = 'Date hors limites (2000 à 2100).';
  };
  check('du', from);
  check('au', to);
  if (Object.keys(errors).length === 0) {
    if (from > to) errors.au = 'La date de fin doit être égale ou postérieure à la date de début.';
    else if (pointsFor(from, to) > MAX_POINTS) errors.au = 'Période trop longue (7 ans au plus).';
  }
  return errors;
}

/** Granularité de l'évolution : par jour jusqu'à 92 jours, par semaine au-delà. */
export function granularityFor(from, to) {
  return spanDays(from, to) <= MAX_DAILY_DAYS ? 'day' : 'week';
}

/** Nombre de points de l'évolution (semaines commençant le lundi, comme le stats-service). */
export function pointsFor(from, to) {
  if (granularityFor(from, to) === 'day') return spanDays(from, to);
  const monday = (n) => n - ((n + 3) % 7); // jour 0 (1970-01-01) = jeudi
  return Math.floor((dayNumber(to) - monday(dayNumber(from))) / 7) + 1;
}

/**
 * Lit la période dans l'adresse : { preset, from, to, granularity, label, errors }.
 * Préréglage inconnu → 30 jours. Personnalisée invalide → errors non vide, from / to tels que saisis.
 */
export function readPeriod(searchParams, today = isoDay()) {
  const requested = searchParams.get('periode');
  if (requested === CUSTOM) {
    const from = searchParams.get('du') ?? '';
    const to = searchParams.get('au') ?? '';
    const errors = validateCustom(from, to);
    const valid = Object.keys(errors).length === 0;
    return {
      preset: CUSTOM, from, to, errors,
      granularity: valid ? granularityFor(from, to) : null,
      label: valid ? `du ${formatDay(from)} au ${formatDay(to)}` : 'période personnalisée',
    };
  }
  const preset = PRESETS.find((p) => p.id === requested) ?? PRESETS.find((p) => p.id === DEFAULT_PRESET);
  const from = addDays(today, -(preset.days - 1));
  return {
    preset: preset.id, from, to: today, errors: {},
    granularity: granularityFor(from, today),
    label: `${preset.label.replace('jours', 'derniers jours')}`,
  };
}

const dayFormatter = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortFormatter = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** « 3 novembre 2026 » (jour AAAA-MM-JJ, sans décalage de fuseau). */
export function formatDay(value) {
  const n = dayNumber(value);
  return n == null ? value : dayFormatter.format(new Date(n * DAY_MS));
}

/** « 3 nov. » */
export function formatShortDay(value) {
  const n = dayNumber(value);
  return n == null ? value : shortFormatter.format(new Date(n * DAY_MS));
}
