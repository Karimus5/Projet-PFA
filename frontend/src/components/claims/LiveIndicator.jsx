/**
 * Indicateur discret du mode de mise à jour du détail (étape R). role="status" : le changement
 * de mode est annoncé poliment aux lecteurs d'écran (« En direct », « Actualisation périodique »).
 */
const MODES = {
  live: { label: 'En direct', dot: 'bg-success', title: 'Les changements apparaissent sans recharger la page.' },
  connecting: { label: 'Connexion…', dot: 'bg-fg-subtle animate-pulse', title: 'Connexion au direct en cours.' },
  polling: {
    label: 'Actualisation périodique',
    dot: 'bg-warning',
    title: 'Direct indisponible : la réclamation est relue toutes les 15 secondes.',
  },
  paused: { label: 'En pause', dot: 'bg-fg-subtle', title: 'Onglet inactif : mise à jour au retour.' },
};

export default function LiveIndicator({ mode }) {
  const config = MODES[mode];
  return (
    <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5 font-mono text-[0.6875rem] uppercase tracking-wider text-fg-subtle">
      {config && (
        <>
          <span aria-hidden="true" className={`size-1.5 rounded-full ${config.dot}`} />
          <span title={config.title}>{config.label}</span>
        </>
      )}
    </span>
  );
}
