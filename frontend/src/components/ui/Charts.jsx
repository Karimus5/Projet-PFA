import { Link } from 'react-router';

/*
 * Graphiques maison (aucune bibliothèque) : les tableaux de bord n'affichent que quelques valeurs
 * (7 statuts au plus, 2 parts), qu'une bibliothèque comme Recharts (~100 Ko gzip + d3) ne
 * justifierait pas. Ces composants sont du HTML pur : thèmes clair/sombre par les jetons,
 * lisibles au lecteur d'écran (listes avec valeurs écrites), infobulle native au survol.
 * Couleurs : chart-1 / chart-2 validés (contraste ≥ 3:1, daltonisme) — voir index.css.
 * Étape 9b (page Statistiques) : même choix, ColumnChart ajouté pour l'évolution (≤ 92 colonnes
 * de deux barres) ; 4 graphiques simples ne justifient toujours pas une bibliothèque.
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

/** Motif hachuré de la 2e série : elle se distingue de la 1re sans la couleur (daltonisme, impression). */
export const HATCH = {
  backgroundImage:
    'repeating-linear-gradient(135deg, var(--chart-2) 0 3px, color-mix(in srgb, var(--chart-2) 35%, transparent) 3px 6px)',
};

/**
 * Colonnes groupées à deux séries (évolution dans le temps) : série 1 pleine (chart-1), série 2
 * hachurée (chart-2), légende écrite. Le dessin est décoratif (aria-hidden) : les valeurs sont dans
 * l'infobulle de chaque point et dans un tableau (masqué à l'écran, lu par les lecteurs d'écran ;
 * `showTable` l'affiche). Repères d'axe : maximum et 0, premier / milieu / dernier point.
 * points : [{ key, label, values: [v1, v2] }] ; series : [label1, label2].
 */
export function ColumnChart({ points, series, caption, showTable = false, columnHeader = 'Période' }) {
  const max = Math.max(1, ...points.flatMap((p) => p.values));
  const ticks = new Set([0, Math.floor((points.length - 1) / 2), points.length - 1]);
  const swatch = (i) => (i === 0 ? { className: 'bg-chart-1' } : { style: HATCH });
  return (
    <figure>
      <figcaption className="mb-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-fg-muted">
        <span className="sr-only">{caption}. </span>
        {series.map((name, i) => (
          <span key={name} className="flex items-center gap-2">
            <span aria-hidden="true" className={`size-3 rounded-sm ${swatch(i).className ?? ''}`} style={swatch(i).style} />
            {name}
          </span>
        ))}
      </figcaption>
      <div aria-hidden="true" className="flex gap-2">
        <div className="flex h-48 flex-col justify-between py-0.5 text-right font-mono text-xs text-fg-subtle tabular-nums">
          <span>{formatNumber(max)}</span>
          <span>0</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex h-48 items-end gap-px border-b border-l border-line">
            {points.map((p) => (
              <div
                key={p.key}
                title={`${p.label} : ${series.map((name, i) => `${formatNumber(p.values[i])} ${name.toLowerCase()}`).join(', ')}`}
                className="group flex h-full min-w-0 flex-1 items-end justify-center gap-px px-px hover:bg-surface-2"
              >
                {p.values.map((value, i) => (
                  <span
                    key={series[i]}
                    className={`block w-full max-w-4 rounded-t-sm ${swatch(i).className ?? ''}`}
                    style={{ ...swatch(i).style, height: value > 0 ? `max(${(value / max) * 100}%, 2px)` : 0 }}
                  />
                ))}
              </div>
            ))}
          </div>
          <div className="relative mt-1.5 h-4 font-mono text-xs text-fg-subtle">
            {points.map((p, index) => ticks.has(index) && (
              <span
                key={p.key}
                className="absolute whitespace-nowrap"
                style={index === 0 ? { left: 0 } : index === points.length - 1 ? { right: 0 }
                  : { left: `${((index + 0.5) / points.length) * 100}%`, transform: 'translateX(-50%)' }}
              >
                {p.label}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className={showTable ? 'mt-4 max-h-72 overflow-auto rounded-md border border-line' : 'sr-only'}>
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-surface-2 text-left text-xs text-fg-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">{columnHeader}</th>
              {series.map((name) => <th key={name} scope="col" className="px-3 py-2 text-right font-medium">{name}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {points.map((p) => (
              <tr key={p.key}>
                <th scope="row" className="px-3 py-1.5 text-left font-normal text-fg">{p.label}</th>
                {p.values.map((value, i) => (
                  <td key={series[i]} className="px-3 py-1.5 text-right font-mono tabular-nums text-fg">{formatNumber(value)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
