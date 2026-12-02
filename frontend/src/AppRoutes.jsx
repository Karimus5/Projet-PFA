import { lazy } from 'react';
import { Route, Routes } from 'react-router';
import { GuestOnlyRoute, ProtectedRoute } from './auth/RouteGuards';
import Layout from './components/Layout';
import AuthLayout from './components/layout/AuthLayout';
import { ConfirmProvider } from './components/ui/ConfirmDialog';
import { ToastProvider } from './components/ui/Toast';
import { ForbiddenPage, NotFoundPage } from './pages/ErrorPages';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';

/*
 * Découpage du code par route : chaque page connectée est un fichier JS séparé, téléchargé à la
 * première visite (React.lazy + Suspense dans Layout). Connexion et inscription restent dans le
 * paquet principal : ce sont les pages d'entrée, affichées sans attente.
 */
const AdminAiPage = lazy(() => import('./pages/AdminAiPage'));
const AdminReferencePage = lazy(() => import('./pages/AdminReferencePage'));
const AdminStatsPage = lazy(() => import('./pages/AdminStatsPage'));
const AdminUsersPage = lazy(() => import('./pages/AdminUsersPage'));
const ClaimDetailPage = lazy(() => import('./pages/ClaimDetailPage'));
const ClaimsListPage = lazy(() => import('./pages/ClaimsListPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const NewClaimPage = lazy(() => import('./pages/NewClaimPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));

/**
 * Plan du site. Les entrées de menu correspondantes sont dans navigation.js.
 * /reclamations et /reclamations/:id servent les trois rôles : le contenu s'adapte au rôle
 * (voir claims/claimRules.js) et le serveur filtre ce que chacun peut voir.
 */
export default function AppRoutes() {
  return (
    // Toasts et modales de confirmation disponibles sur toutes les pages (useToast, useConfirm).
    <ToastProvider>
      <ConfirmProvider>
        <Routes>
      <Route element={<GuestOnlyRoute />}>
        <Route element={<AuthLayout />}>
          <Route path="connexion" element={<LoginPage />} />
          <Route path="inscription" element={<RegisterPage />} />
        </Route>
      </Route>

      <Route element={<Layout />}>
        <Route element={<ProtectedRoute />}>
          {/* Accueil = tableau de bord propre au rôle */}
          <Route index element={<DashboardPage />} />
          <Route path="profil" element={<ProfilePage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="reclamations" element={<ClaimsListPage />} />
          <Route path="reclamations/:id" element={<ClaimDetailPage />} />
        </Route>

        <Route element={<ProtectedRoute roles={['CLIENT']} />}>
          <Route path="reclamations/nouvelle" element={<NewClaimPage />} />
        </Route>

        <Route element={<ProtectedRoute roles={['ADMIN']} />}>
          <Route path="admin/utilisateurs" element={<AdminUsersPage />} />
          <Route path="admin/referentiels" element={<AdminReferencePage />} />
          <Route path="admin/ia" element={<AdminAiPage />} />
          <Route path="admin/statistiques" element={<AdminStatsPage />} />
        </Route>

        <Route path="403" element={<ForbiddenPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
        </Routes>
      </ConfirmProvider>
    </ToastProvider>
  );
}
