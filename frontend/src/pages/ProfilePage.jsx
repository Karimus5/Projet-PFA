import { KeyRound, UserRound } from 'lucide-react';
import { useState } from 'react';
import { authApi } from '../api/authApi';
import { useAuth } from '../auth/AuthContext';
import Alert from '../components/Alert';
import FormField from '../components/FormField';
import { Spinner } from '../components/PageLoader';
import Avatar from '../components/ui/Avatar';
import { useToast } from '../components/ui/Toast';
import { ROLE_LABELS } from '../config';
import { formatDate } from '../utils/format';
import { compact, validateName, validatePassword } from '../utils/validation';

/** BF4 : consultation et modification du profil. */
export default function ProfilePage() {
  const { user } = useAuth();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Mon profil</h1>
        <p className="mt-1 text-sm text-fg-muted">Consultez et modifiez vos informations personnelles.</p>
      </div>

      <section className="card" aria-labelledby="infos-titre">
        <div className="flex items-center gap-4">
          <Avatar name={user.name} tone="SELF" size="lg" />
          <div className="min-w-0">
            <h2 id="infos-titre" className="card-title">Informations du compte</h2>
            <p className="truncate text-sm text-fg-muted">{user.email}</p>
          </div>
        </div>
        <dl className="mt-5 grid gap-4 border-t border-line pt-5 sm:grid-cols-2 lg:grid-cols-4">
          <Info label="Nom" value={user.name} />
          <Info label="Email" value={user.email} />
          <Info label="Rôle" value={ROLE_LABELS[user.role] ?? user.role} />
          <Info label="Membre depuis" value={formatDate(user.createdAt)} />
        </dl>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <NameForm />
        <PasswordForm />
      </div>
    </div>
  );
}

function Info({ label, value }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-sm text-fg">{value}</dd>
    </div>
  );
}

function NameForm() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(user.name);
  const [fieldErrors, setFieldErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setMessage(null);
    const errors = compact({ name: validateName(name) });
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSaving(true);
    try {
      const updated = await authApi.updateMe({ name: name.trim() });
      updateUser(updated);
      toast.success('Votre nom a été mis à jour.');
    } catch (err) {
      setFieldErrors(err.fieldErrors ?? {});
      setMessage({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card" aria-labelledby="nom-titre">
      <h2 id="nom-titre" className="card-title flex items-center gap-2"><UserRound aria-hidden="true" className="size-4 text-fg-subtle" />Modifier mon nom</h2>
      <form className="mt-4 space-y-4" onSubmit={handleSubmit} noValidate>
        {message && <Alert type={message.type}>{message.text}</Alert>}
        <FormField id="profil-nom" label="Nom complet" autoComplete="name" value={name}
          onChange={(e) => setName(e.target.value)} error={fieldErrors.name} />
        <button type="submit" className="btn-primary" disabled={saving || name.trim() === user.name}>
          {saving && <Spinner className="h-4 w-4" />}
          Enregistrer
        </button>
      </form>
    </section>
  );
}

function PasswordForm() {
  const { updateUser } = useAuth();
  const toast = useToast();
  const empty = { currentPassword: '', newPassword: '', confirm: '' };
  const [form, setForm] = useState(empty);
  const [fieldErrors, setFieldErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);

  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  async function handleSubmit(event) {
    event.preventDefault();
    setMessage(null);
    const errors = compact({
      currentPassword: form.currentPassword ? null : 'Saisissez votre mot de passe actuel',
      newPassword: validatePassword(form.newPassword),
      confirm: form.confirm === form.newPassword ? null : 'Les mots de passe ne correspondent pas',
    });
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSaving(true);
    try {
      const updated = await authApi.updateMe({
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      });
      updateUser(updated);
      setForm(empty);
      toast.success('Votre mot de passe a été modifié.');
    } catch (err) {
      setFieldErrors(err.fieldErrors ?? {});
      setMessage({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card" aria-labelledby="mdp-titre">
      <h2 id="mdp-titre" className="card-title flex items-center gap-2"><KeyRound aria-hidden="true" className="size-4 text-fg-subtle" />Changer mon mot de passe</h2>
      <form className="mt-4 space-y-4" onSubmit={handleSubmit} noValidate>
        {message && <Alert type={message.type}>{message.text}</Alert>}
        <FormField id="currentPassword" label="Mot de passe actuel" type="password" autoComplete="current-password"
          value={form.currentPassword} onChange={update('currentPassword')} error={fieldErrors.currentPassword} />
        <FormField id="newPassword" label="Nouveau mot de passe" type="password" autoComplete="new-password"
          value={form.newPassword} onChange={update('newPassword')} error={fieldErrors.newPassword}
          hint="Au moins 8 caractères." />
        <FormField id="confirmNewPassword" label="Confirmer le nouveau mot de passe" type="password"
          autoComplete="new-password" value={form.confirm} onChange={update('confirm')} error={fieldErrors.confirm} />
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving && <Spinner className="h-4 w-4" />}
          Changer le mot de passe
        </button>
      </form>
    </section>
  );
}
