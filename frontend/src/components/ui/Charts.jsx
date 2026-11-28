import { Link } from 'react-router';

/*
 * Graphiques maison (aucune bibliothèque) : les tableaux de bord n'affichent que quelques valeurs
 * (7 statuts au plus, 2 parts), qu'une bibliothèque comme Recharts (~100 Ko gzip + d3) ne
 * justifierait pas. Ces composants sont du HTML pur : thèmes clair/sombre par les jetons,
 * lisibles au lecteur d'écran (listes avec valeurs écrites), infobulle native au survol.
 * Couleurs : chart-1 / chart-2 validés (contraste ≥ 3:1, daltonisme) — voir index.css.
 */

const number = new Intl.NumberFormat('fr-FR');
export const formatNumber = (value) => (value == null ? '—' : number.format(value));

function percent(value, total) {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

/**
 * Barres horizontales à une seule série (chart-1), valeurs écrites à droite.
 * items : [{ key, label, value, to?, dot? }] — `dot` = classe de pastille (repère, pas l'identité).
 */
export function BarList({ items, label }) {
  const max = Math.max(1, ...items.map((item) => item.value ?? 0));
  const total = items.reduce((sum, item) => sum + (item.value ?? 0), 0);
  return (
    <ul aria-label={label} className="space-y-2.5">
      {items.map((item) => {
        const width = ((item.value ?? 0) / max) * 100;
        const text = `${item.label} : ${formatNumber(item.value)} (${percent(item.value ?? 0, total)} %)`;
        const content = (
          <>
            <span className="flex items-center justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2 text-fg">
                {item.dot && <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${item.dot}`} />}
                <span className="truncate">{item.label}</span>
              </span>
              <span className="font-mono tabular-nums text-fg">
                {formatNumber(item.value)}
                <span className="ml-1.5 text-xs text-fg-subtle">{percent(item.value ?? 0, total)} %</span>
              </span>
            </span>
            <span aria-hidden="true" className="mt-1.5 block h-1.5 w-full rounded-full bg-surface-3">
              {width > 0 && (
                <span className="block h-full rounded-full bg-chart-1 transition-[width] duration-500" style={{ width: `max(${width}%, 4px)` }} />
              )}
            </span>
          </>
        );
        return (
          <li key={item.key} title={text}>
            {item.to ? (
              <Link to={item.to} className="-mx-2 block rounded-md px-2 py-1 hover:bg-surface-2">
                {content}
              </Link>
            ) : (
              <div className="py-1">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Barre « partie / tout » à deux segments (chart-1, chart-2), séparés par un filet de 2 px,
 * avec légende étiquetée (valeur + pourcentage) : l'identité n'est jamais portée par la seule couleur.
 */
export function SplitBar({ segments, label }) {
  const total = segments.reduce((sum, s) => sum + (s.value ?? 0), 0);
  const colors = ['bg-chart-1', 'bg-chart-2'];
  return (
    <figure>
      <div
        role="img"
        aria-label={`${label} : ${segments.map((s) => `${s.label} ${formatNumber(s.value)} (${percent(s.value, total)} %)`).join(', ')}`}
        className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-3"
      >
        {total > 0 && segments.map((s, i) => s.value > 0 && (
          <span key={s.label} title={`${s.label} : ${formatNumber(s.value)}`} className={`h-full first:rounded-l-full last:rounded-r-full ${colors[i]}`}
            style={{ width: `${(s.value / total) * 100}%` }} />
        ))}
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {segments.map((s, i) => (
          <span key={s.label} className="flex items-center gap-2 text-fg-muted">
            <span aria-hidden="true" className={`size-2 rounded-full ${colors[i]}`} />
            {s.label}
            <span className="font-mono tabular-nums text-fg">{formatNumber(s.value)}</span>
            <span className="font-mono text-xs text-fg-subtle">{percent(s.value, total)} %</span>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/**
 * Tuile d'indicateur (chiffre clé). `to` : la tuile devient un lien vers la liste correspondante.
 * `emphasis` : filet d'accent à gauche (indicateur qui appelle une action).
 */
export function StatTile({ label, value, hint, icon: Icon, to, emphasis = false, testId }) {
  const body = (
    <>
      <span className="flex items-start justify-between gap-3">
        <span className="eyebrow">{label}</span>
        {Icon && <Icon aria-hidden="true" className={`size-4 shrink-0 ${emphasis ? 'text-accent' : 'text-fg-subtle'}`} />}
      </span>
      <span data-testid={testId} className="mt-3 block font-mono text-3xl font-medium tabular-nums tracking-tight text-fg">
        {typeof value === 'number' ? formatNumber(value) : value ?? '—'}
      </span>
      {hint && <span className="mt-1.5 block text-xs text-fg-muted">{hint}</span>}
    </>
  );
  const classes = `relative block overflow-hidden rounded-lg border border-line bg-surface p-5 shadow-card ${
    emphasis ? 'before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-accent' : ''
  }`;
  return to ? (
    <Link to={to} className={`${classes} transition-colors hover:border-line-strong hover:bg-surface-2`}>{body}</Link>
  ) : (
    <div className={classes}>{body}</div>
  );
}
