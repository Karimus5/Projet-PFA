import {
  Bell,
  ChartColumn,
  FilePlus2,
  FolderTree,
  Inbox,
  LayoutDashboard,
  Sparkles,
  UserRound,
  Users,
} from 'lucide-react';

/**
 * Entrées du menu latéral, filtrées selon le rôle de l'utilisateur et regroupées par `section`.
 * available: false = emplacement réservé pour une page future (affiché « Bientôt », non cliquable).
 * Pour activer une page plus tard : lui donner un chemin `to`, passer available à true et ajouter
 * la route dans AppRoutes.jsx (et son libellé dans BREADCRUMB_LABELS).
 * exclude : sous-chemin qui ne doit pas mettre l'entrée en surbrillance (il a sa propre entrée).
 * end : surbrillance seulement sur le chemin exact (Accueil).
 */
export const NAV_SECTIONS = [
  { id: 'main', label: 'Pilotage' },
  { id: 'admin', label: 'Administration' },
  { id: 'account', label: 'Compte' },
];

const ALL = ['CLIENT', 'AGENT', 'ADMIN'];

export const NAV_ITEMS = [
  { label: 'Tableau de bord', to: '/', roles: ALL, available: true, icon: LayoutDashboard, section: 'main', end: true },

  // Réclamations : même page, contenu selon le rôle (BF6-BF9, BF11-BF15, BF23)
  { label: 'Mes réclamations', to: '/reclamations', roles: ['CLIENT'], available: true, icon: Inbox, section: 'main', exclude: '/reclamations/nouvelle' },
  { label: 'Nouvelle réclamation', to: '/reclamations/nouvelle', roles: ['CLIENT'], available: true, icon: FilePlus2, section: 'main' },
  { label: 'Réclamations du service', to: '/reclamations', roles: ['AGENT'], available: true, icon: Inbox, section: 'main' },
  { label: 'Réclamations', to: '/reclamations', roles: ['ADMIN'], available: true, icon: Inbox, section: 'main' },

  // Notifications (BF10, notification-service) : tous les rôles.
  { label: 'Notifications', to: '/notifications', roles: ALL, available: true, icon: Bell, section: 'main' },
  // Statistiques (stats-service, BF24-BF26, étape 9b) : ADMIN seulement (la gateway l'exige aussi).
  { label: 'Statistiques', to: '/admin/statistiques', roles: ['ADMIN'], available: true, icon: ChartColumn, section: 'main' },

  { label: 'Référentiels', to: '/admin/referentiels', roles: ['ADMIN'], available: true, icon: FolderTree, section: 'admin' }, // BF22
  { label: 'Utilisateurs', to: '/admin/utilisateurs', roles: ['ADMIN'], available: true, icon: Users, section: 'admin' }, // BF21
  { label: 'Intelligence artificielle', to: '/admin/ia', roles: ['ADMIN'], available: true, icon: Sparkles, section: 'admin' }, // BF20, BF25 (IA)

  { label: 'Mon profil', to: '/profil', roles: ALL, available: true, icon: UserRound, section: 'account' },
];

export function navItemsFor(role) {
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}

/** Sections non vides pour un rôle, avec leurs entrées : [{ id, label, items }]. */
export function navSectionsFor(role) {
  const items = navItemsFor(role);
  return NAV_SECTIONS.map((section) => ({ ...section, items: items.filter((item) => item.section === section.id) }))
    .filter((section) => section.items.length > 0);
}

/** Référence lisible d'une réclamation : 42 → « R-0042 » (affichage seulement ; l'API utilise l'id). */
export function claimRef(id) {
  return `R-${String(id).padStart(4, '0')}`;
}

const CLAIMS_LABEL = { CLIENT: 'Mes réclamations', AGENT: 'Réclamations du service', ADMIN: 'Réclamations' };

/**
 * Fil d'Ariane déduit du chemin : [{ label, to? }] (le dernier élément est la page courante, sans lien).
 * Tableau vide sur l'accueil (le fil n'apporterait rien).
 */
export function breadcrumbsFor(pathname, role) {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) return [];
  const crumbs = [{ label: 'Accueil', to: '/' }];
  const [first, second] = parts;

  if (first === 'reclamations') {
    crumbs.push({ label: CLAIMS_LABEL[role] ?? 'Réclamations', to: '/reclamations' });
    if (second === 'nouvelle') crumbs.push({ label: 'Nouvelle réclamation' });
    else if (second) crumbs.push({ label: /^\d+$/.test(second) ? claimRef(second) : second });
  } else if (first === 'admin') {
    crumbs.push({ label: 'Administration' });
    const labels = {
      utilisateurs: 'Utilisateurs', referentiels: 'Référentiels', ia: 'Intelligence artificielle', statistiques: 'Statistiques',
    };
    if (second) crumbs.push({ label: labels[second] ?? second });
  } else if (first === 'profil') {
    crumbs.push({ label: 'Mon profil' });
  } else if (first === 'notifications') {
    crumbs.push({ label: 'Notifications' });
  } else {
    return [];
  }
  // Le dernier élément est la page courante : pas de lien.
  const last = crumbs[crumbs.length - 1];
  crumbs[crumbs.length - 1] = { label: last.label };
  return crumbs;
}
