import { RefreshCw, UserCheck, UserPlus, UserX } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { authApi } from '../api/authApi';
import { useAuth } from '../auth/AuthContext';
import Alert from '../components/Alert';
import FormField from '../components/FormField';
import { Spinner } from '../components/PageLoader';
import Avatar from '../components/ui/Avatar';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { ListSkeleton } from '../components/ui/Skeleton';
import { ErrorState } from '../components/ui/States';
import { useToast } from '../components/ui/Toast';
import { ROLE_LABELS, ROLES } from '../config';
import { formatDate } from '../utils/format';
import { compact, validateEmail, validateName, validatePassword } from '../utils/validation';

const TH = 'px-5 py-3 text-left font-mono text-[0.6875rem] font-medium uppercase tracking-wider text-fg-subtle';
const TD = 'px-5 py-3 align-middle max-md:p-0';

/** BF21 : gestion des utilisateurs (réservée au rôle ADMIN, vérifié aussi par la gateway). */
export default function AdminUsersPage() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const toast = useToast();
  const confirm = useConfirm();
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setUsers(await authApi.listUsers());
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const replaceUser = (updated) => setUsers((list) => list.map((u) => (u.id === updated.id ? updated : u)));

  async function changeRole(target, role) {
    if (role === target.role) return;
    setBusyId(target.id);
    try {
      const updated = await authApi.changeRole(target.id, role);
      replaceUser(updated);
      toast.success(`Rôle de ${updated.name} changé en « ${ROLE_LABELS[updated.role]} ».`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function toggleActive(target) {
    const activate = !target.active;
    if (!activate) {
      const ok = await confirm({
        title: `Désactiver le compte de ${target.name} ?`,
        message: 'Il ne pourra plus se connecter. Vous pourrez le réactiver à tout moment.',
        confirmLabel: 'Désactiver',
      });
      if (!ok) return;
    }
    setBusyId(target.id);
    try {
      const updated = await authApi.changeStatus(target.id, activate);
      replaceUser(updated);
      toast.success(`Compte de ${updated.name} ${updated.active ? 'activé' : 'désactivé'}.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  }

  function handleCreated(created) {
    setUsers((list) => [...list, created]);
    toast.success(`Compte ${ROLE_LABELS[created.role]} créé pour ${created.name}.`);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Gestion des utilisateurs</h1>
        <p className="mt-1 text-sm text-fg-muted">
          Créez des comptes agent ou administrateur, modifiez les rôles et activez ou désactivez les comptes.
        </p>
      </div>

      <CreateUserForm onCreated={handleCreated} />

      <section className="overflow-hidden rounded-lg border border-line bg-surface shadow-card" aria-labelledby="liste-titre">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 id="liste-titre" className="card-title">
            Utilisateurs {!loading && !loadError && <span className="font-mono text-xs font-normal text-fg-subtle">({users.length})</span>}
          </h2>
          <button type="button" className="btn-secondary btn-sm" onClick={load} disabled={loading}>
            <RefreshCw aria-hidden="true" />
            Actualiser
          </button>
        </div>

        {loading ? (
          <ListSkeleton label="Chargement des utilisateurs…" rows={4} />
        ) : loadError ? (
          <ErrorState title="Impossible de charger les utilisateurs" message={loadError} onRetry={load} />
        ) : (
          /* Un seul tableau ; sous md, chaque ligne devient une carte (rôles ARIA explicites). */
          <table role="table" className="w-full text-sm max-md:block">
            <thead role="rowgroup" className="border-b border-line bg-surface-2 max-md:sr-only">
              <tr role="row">
                {['Utilisateur', 'Rôle', 'Statut', 'Créé le'].map((label) => (
                  <th key={label} role="columnheader" scope="col" className={TH}>{label}</th>
                ))}
                <th role="columnheader" scope="col" className={`${TH} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-line max-md:block">
              {users.map((u) => {
                const isSelf = u.id === currentUser.id;
                const busy = busyId === u.id;
                return (
                  <tr key={u.id} role="row" className="max-md:grid max-md:grid-cols-[1fr_auto] max-md:items-center max-md:gap-3 max-md:p-4">
                    <td role="cell" className={`${TD} max-md:col-span-2`}>
                      <span className="flex items-center gap-3">
                        <Avatar name={u.name} tone={u.role} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-fg">
                            {u.name} {isSelf && <span className="text-xs font-normal text-fg-subtle">(vous)</span>}
                          </span>
                          <span className="block truncate text-xs text-fg-muted">{u.email}</span>
                        </span>
                      </span>
                    </td>
                    <td role="cell" className={TD}>
                      <label className="sr-only" htmlFor={`role-${u.id}`}>Rôle de {u.name}</label>
                      <select
                        id={`role-${u.id}`}
                        className="input w-auto py-1.5"
                        value={u.role}
                        disabled={isSelf || busy}
                        onChange={(e) => changeRole(u, e.target.value)}
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>{ROLE_LABELS[role]}</option>
                        ))}
                      </select>
                    </td>
                    <td role="cell" className={`${TD} max-md:justify-self-end`}>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-xs font-medium text-fg">
                        <span aria-hidden="true" className={`size-1.5 rounded-full ${u.active ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
                        {u.active ? 'Actif' : 'Désactivé'}
                      </span>
                    </td>
                    <td role="cell" className={`${TD} whitespace-nowrap font-mono text-xs text-fg-muted`}>
                      <span className="font-sans md:hidden">Créé le </span>{formatDate(u.createdAt)}
                    </td>
                    <td role="cell" className={`${TD} text-right max-md:justify-self-end`}>
                      {isSelf ? (
                        <span className="text-xs text-fg-subtle">—</span>
                      ) : (
                        <button
                          type="button"
                          className={u.active ? 'btn-secondary btn-sm text-danger' : 'btn-secondary btn-sm text-success'}
                          disabled={busy}
                          onClick={() => toggleActive(u)}
                          aria-label={`${u.active ? 'Désactiver' : 'Activer'} le compte de ${u.name}`}
                        >
                          {busy ? <Spinner className="h-3 w-3" /> : u.active ? <UserX aria-hidden="true" /> : <UserCheck aria-hidden="true" />}
                          {u.active ? 'Désactiver' : 'Activer'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function CreateUserForm({ onCreated }) {
  const empty = { name: '', email: '', password: '', role: 'AGENT' };
  const [form, setForm] = useState(empty);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    const errors = compact({
      name: validateName(form.name),
      email: validateEmail(form.email),
      password: validatePassword(form.password),
    });
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSaving(true);
    try {
      const created = await authApi.createUser({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
      });
      setForm(empty);
      onCreated(created);
    } catch (err) {
      const serverErrors = { ...(err.fieldErrors ?? {}) };
      if (err.status === 409) serverErrors.email = err.message;
      setFieldErrors(serverErrors);
      setError(err.status === 409 ? null : err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card" aria-labelledby="creation-titre">
      <h2 id="creation-titre" className="card-title flex items-center gap-2"><UserPlus aria-hidden="true" className="size-4 text-fg-subtle" />Créer un agent ou un administrateur</h2>
      <p className="mt-1 text-sm text-fg-muted">Les clients créent eux-mêmes leur compte via l'inscription.</p>
      {error && (
        <div className="mt-4">
          <Alert type="error">{error}</Alert>
        </div>
      )}
      <form className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-5 lg:items-start" onSubmit={handleSubmit} noValidate>
        <FormField id="new-name" label="Nom complet" value={form.name} onChange={update('name')} error={fieldErrors.name} />
        <FormField id="new-email" label="Email" type="email" value={form.email} onChange={update('email')}
          error={fieldErrors.email} />
        <FormField id="new-password" label="Mot de passe initial" type="password" autoComplete="new-password"
          value={form.password} onChange={update('password')} error={fieldErrors.password} hint="Au moins 8 caractères." />
        <div>
          <label htmlFor="new-role" className="label">Rôle</label>
          <select id="new-role" className="input" value={form.role} onChange={update('role')}>
            <option value="AGENT">{ROLE_LABELS.AGENT}</option>
            <option value="ADMIN">{ROLE_LABELS.ADMIN}</option>
          </select>
        </div>
        <div className="lg:pt-7">
          <button type="submit" className="btn-primary w-full" disabled={saving}>
            {saving && <Spinner className="h-4 w-4" />}
            Créer le compte
          </button>
        </div>
      </form>
    </section>
  );
}
