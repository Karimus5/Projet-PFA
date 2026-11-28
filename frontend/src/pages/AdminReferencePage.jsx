import { Pencil, Plus, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { authApi } from '../api/authApi';
import { claimsApi } from '../api/claimsApi';
import { describeError } from '../claims/errors';
import FormField from '../components/FormField';
import { Spinner } from '../components/PageLoader';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { Skeleton, SkeletonRegion } from '../components/ui/Skeleton';
import { EmptyState, ErrorState } from '../components/ui/States';
import { useToast } from '../components/ui/Toast';
import { compact, validateRefDescription, validateRefName } from '../utils/validation';

/**
 * BF22 : gestion des services et des catégories (CRUD) et rattachement des agents aux services
 * (l'agent est choisi parmi les comptes AGENT actifs d'auth-service). Réservé au rôle ADMIN.
 */
export default function AdminReferencePage() {
  const [services, setServices] = useState([]);
  const [categories, setCategories] = useState([]);
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [serviceList, categoryList, users] = await Promise.all([
        claimsApi.listServices(),
        claimsApi.listCategories(),
        authApi.listUsers(),
      ]);
      setServices(serviceList);
      setCategories(categoryList);
      setAgents(users.filter((u) => u.role === 'AGENT'));
    } catch (err) {
      setLoadError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** Exécute une écriture, affiche le résultat et recharge les listes. Renvoie l'erreur ou null. */
  const perform = useCallback(
    async (action, successText) => {
      try {
        await action();
        toast.success(successText);
        await load();
        return null;
      } catch (err) {
        toast.error(describeError(err));
        return err;
      }
    },
    [load, toast],
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Référentiels</h1>
        <p className="mt-1 text-sm text-fg-muted">
          Services de traitement, catégories de réclamations et agents rattachés à chaque service.
        </p>
      </div>

      {loading ? (
        <SkeletonRegion label="Chargement des référentiels…" className="space-y-6">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-48" />)}
        </SkeletonRegion>
      ) : loadError ? (
        <div className="card p-0"><ErrorState title="Référentiels indisponibles" message={loadError} onRetry={load} /></div>
      ) : (
        <>
          <ServicesSection services={services} onPerform={perform} />
          <CategoriesSection categories={categories} services={services} onPerform={perform} />
          <ServiceAgentsSection services={services} agents={agents} onPerform={perform} />
        </>
      )}
    </div>
  );
}

// --- Services ----------------------------------------------------------------------------------

function ServicesSection({ services, onPerform }) {
  const [editingId, setEditingId] = useState(null);
  const confirm = useConfirm();

  async function remove(service) {
    const ok = await confirm({
      title: `Supprimer le service « ${service.name} » ?`,
      message: 'Cette action est définitive. Un service qui traite encore des catégories ou des réclamations ne peut pas être supprimé.',
      confirmLabel: 'Supprimer',
    });
    if (!ok) return;
    await onPerform(() => claimsApi.deleteService(service.id), `Service « ${service.name} » supprimé.`);
  }

  return (
    <section className="card" aria-labelledby="services-titre">
      <h2 id="services-titre" className="card-title">Services ({services.length})</h2>
      <p className="mt-1 text-xs text-fg-subtle">
        Un service qui traite encore des catégories ou des réclamations ne peut pas être supprimé.
      </p>
      <ul className="mt-4 divide-y divide-line">
        {services.map((service) =>
          editingId === service.id ? (
            <li key={service.id} className="py-3">
              <RefForm
                idPrefix={`service-${service.id}`}
                initial={{ name: service.name, description: service.description ?? '' }}
                submitLabel="Enregistrer"
                onCancel={() => setEditingId(null)}
                onSubmit={async (data) => {
                  const err = await onPerform(() => claimsApi.updateService(service.id, data), 'Service modifié.');
                  if (!err) setEditingId(null);
                  return err;
                }}
              />
            </li>
          ) : (
            <li key={service.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0 text-sm">
                <p className="font-medium text-fg">{service.name}</p>
                {service.description && <p className="text-fg-subtle">{service.description}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" className="btn-secondary btn-sm" onClick={() => setEditingId(service.id)}
                  aria-label={`Modifier le service ${service.name}`}>
                  <Pencil aria-hidden="true" />
                  Modifier
                </button>
                <button type="button" className="btn-danger btn-sm" onClick={() => remove(service)}
                  aria-label={`Supprimer le service ${service.name}`}>
                  <Trash2 aria-hidden="true" />
                  Supprimer
                </button>
              </div>
            </li>
          ),
        )}
      </ul>
      <div className="mt-4 border-t border-line pt-4">
        <h3 className="mb-2 text-sm font-medium text-fg">Nouveau service</h3>
        <RefForm
          idPrefix="nouveau-service"
          initial={{ name: '', description: '' }}
          submitLabel="Créer le service"
          resetOnSuccess
          onSubmit={(data) => onPerform(() => claimsApi.createService(data), `Service « ${data.name} » créé.`)}
        />
      </div>
    </section>
  );
}

// --- Catégories --------------------------------------------------------------------------------

function CategoriesSection({ categories, services, onPerform }) {
  const [editingId, setEditingId] = useState(null);
  const confirm = useConfirm();

  async function remove(category) {
    const ok = await confirm({
      title: `Supprimer la catégorie « ${category.name} » ?`,
      message: 'Cette action est définitive.',
      confirmLabel: 'Supprimer',
    });
    if (!ok) return;
    await onPerform(() => claimsApi.deleteCategory(category.id), `Catégorie « ${category.name} » supprimée.`);
  }

  return (
    <section className="card" aria-labelledby="categories-titre">
      <h2 id="categories-titre" className="card-title">Catégories ({categories.length})</h2>
      <p className="mt-1 text-xs text-fg-subtle">Chaque catégorie est traitée par un service.</p>
      <ul className="mt-4 divide-y divide-line">
        {categories.map((category) =>
          editingId === category.id ? (
            <li key={category.id} className="py-3">
              <RefForm
                idPrefix={`categorie-${category.id}`}
                initial={{
                  name: category.name,
                  description: category.description ?? '',
                  serviceId: String(category.service?.id ?? ''),
                }}
                services={services}
                submitLabel="Enregistrer"
                onCancel={() => setEditingId(null)}
                onSubmit={async (data) => {
                  const err = await onPerform(() => claimsApi.updateCategory(category.id, data), 'Catégorie modifiée.');
                  if (!err) setEditingId(null);
                  return err;
                }}
              />
            </li>
          ) : (
            <li key={category.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0 text-sm">
                <p className="font-medium text-fg">
                  {category.name} <span className="font-normal text-fg-subtle">→ {category.service?.name}</span>
                </p>
                {category.description && <p className="text-fg-subtle">{category.description}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" className="btn-secondary btn-sm" onClick={() => setEditingId(category.id)}
                  aria-label={`Modifier la catégorie ${category.name}`}>
                  <Pencil aria-hidden="true" />
                  Modifier
                </button>
                <button type="button" className="btn-danger btn-sm" onClick={() => remove(category)}
                  aria-label={`Supprimer la catégorie ${category.name}`}>
                  <Trash2 aria-hidden="true" />
                  Supprimer
                </button>
              </div>
            </li>
          ),
        )}
      </ul>
      <div className="mt-4 border-t border-line pt-4">
        <h3 className="mb-2 text-sm font-medium text-fg">Nouvelle catégorie</h3>
        <RefForm
          idPrefix="nouvelle-categorie"
          initial={{ name: '', description: '', serviceId: '' }}
          services={services}
          submitLabel="Créer la catégorie"
          resetOnSuccess
          onSubmit={(data) => onPerform(() => claimsApi.createCategory(data), `Catégorie « ${data.name} » créée.`)}
        />
      </div>
    </section>
  );
}

/**
 * Formulaire nom + description (+ service si `services` est fourni, pour une catégorie).
 * onSubmit(data) renvoie l'erreur de l'API (pour les erreurs par champ) ou null.
 */
function RefForm({ idPrefix, initial, services, submitLabel, onSubmit, onCancel, resetOnSuccess }) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const withService = Array.isArray(services);

  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  async function handleSubmit(event) {
    event.preventDefault();
    const validation = compact({
      name: validateRefName(form.name),
      description: validateRefDescription(form.description),
      serviceId: withService && !form.serviceId ? 'Le service est obligatoire' : null,
    });
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    const data = { name: form.name.trim(), description: form.description.trim() || undefined };
    if (withService) data.serviceId = Number(form.serviceId);
    setSaving(true);
    const err = await onSubmit(data);
    setSaving(false);
    if (err) {
      const serverErrors = { ...(err.fieldErrors ?? {}) };
      if (err.status === 409 && /nom/i.test(err.message)) serverErrors.name = err.message;
      setErrors(serverErrors);
    } else if (resetOnSuccess) {
      setForm(initial);
      setErrors({});
    }
  }

  return (
    <form className="grid gap-3 md:grid-cols-4 md:items-start" onSubmit={handleSubmit} noValidate>
      <FormField id={`${idPrefix}-nom`} label="Nom" value={form.name} onChange={update('name')} error={errors.name} />
      <FormField
        id={`${idPrefix}-description`}
        label="Description"
        value={form.description}
        onChange={update('description')}
        error={errors.description}
        className={withService ? '' : 'md:col-span-2'}
      />
      {withService && (
        <div>
          <label htmlFor={`${idPrefix}-service`} className="label">Service</label>
          <select
            id={`${idPrefix}-service`}
            className={`input ${errors.serviceId ? 'input-error' : ''}`}
            value={form.serviceId}
            onChange={update('serviceId')}
            aria-invalid={errors.serviceId ? 'true' : undefined}
          >
            <option value="">— Choisir —</option>
            {services.map((service) => (
              <option key={service.id} value={service.id}>{service.name}</option>
            ))}
          </select>
          {errors.serviceId && <p className="mt-1 text-sm text-danger">{errors.serviceId}</p>}
        </div>
      )}
      <div className="flex gap-2 md:pt-6">
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? <Spinner className="h-4 w-4" /> : !onCancel && <Plus aria-hidden="true" />}
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>Annuler</button>
        )}
      </div>
    </form>
  );
}

// --- Agents des services -----------------------------------------------------------------------

function ServiceAgentsSection({ services, agents, onPerform }) {
  const [serviceId, setServiceId] = useState(services[0] ? String(services[0].id) : '');
  const [members, setMembers] = useState([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState(null);
  const [agentId, setAgentId] = useState('');
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();

  const loadMembers = useCallback(async () => {
    if (!serviceId) return;
    setMembersLoading(true);
    setMembersError(null);
    try {
      setMembers(await claimsApi.listServiceAgents(serviceId));
    } catch (err) {
      setMembersError(describeError(err));
    } finally {
      setMembersLoading(false);
    }
  }, [serviceId]);

  useEffect(() => {
    setAgentId('');
    loadMembers();
  }, [loadMembers]);

  const service = services.find((s) => String(s.id) === serviceId);
  const memberIds = new Set(members.map((m) => m.agentId));
  const candidates = agents.filter((agent) => agent.active && !memberIds.has(agent.id));

  async function add() {
    const agent = agents.find((a) => String(a.id) === agentId);
    if (!agent) return;
    setBusy(true);
    const err = await onPerform(
      () => claimsApi.addServiceAgent(Number(serviceId), agent.id, agent.name),
      `${agent.name} rattaché(e) au service « ${service?.name} ».`,
    );
    setBusy(false);
    if (!err) setAgentId('');
    await loadMembers();
  }

  async function remove(member) {
    const ok = await confirm({
      title: `Retirer ${member.agentName} du service « ${service?.name} » ?`,
      message: 'L’agent ne verra plus les réclamations de ce service (sauf celles qui lui sont affectées).',
      confirmLabel: 'Retirer',
    });
    if (!ok) return;
    setBusy(true);
    await onPerform(
      () => claimsApi.removeServiceAgent(Number(serviceId), member.agentId),
      `${member.agentName} retiré(e) du service « ${service?.name} ».`,
    );
    setBusy(false);
    await loadMembers();
  }

  return (
    <section className="card" aria-labelledby="agents-titre">
      <h2 id="agents-titre" className="card-title">Agents des services</h2>
      <p className="mt-1 text-xs text-fg-subtle">
        Un agent voit les réclamations des services auxquels il est rattaché et peut y être affecté.
      </p>
      {services.length === 0 ? (
        <p className="mt-3 text-sm text-fg-subtle">Créez d’abord un service.</p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="sm:w-72">
            <label htmlFor="agents-service" className="label">Service</label>
            <select id="agents-service" className="input" value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
              {services.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>

          {membersLoading ? (
            <SkeletonRegion label="Chargement des agents…" className="space-y-2">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </SkeletonRegion>
          ) : membersError ? (
            <ErrorState compact message={membersError} onRetry={loadMembers} />
          ) : members.length === 0 ? (
            <EmptyState compact title="Aucun agent rattaché à ce service">Choisissez un agent ci-dessous pour le rattacher.</EmptyState>
          ) : (
            <ul className="divide-y divide-line" aria-label={`Agents du service ${service?.name ?? ''}`}>
              {members.map((member) => (
                <li key={member.agentId} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="font-medium text-fg">
                    {member.agentName} <span className="font-normal text-fg-subtle">(n° {member.agentId})</span>
                  </span>
                  <button type="button" className="btn-danger btn-sm" disabled={busy} onClick={() => remove(member)}
                    aria-label={`Retirer ${member.agentName} du service`}>
                    <UserMinus aria-hidden="true" />
                    Retirer
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
            <div className="sm:w-72">
              <label htmlFor="agents-ajout" className="label">Agent à rattacher</label>
              <select id="agents-ajout" className="input" value={agentId} onChange={(e) => setAgentId(e.target.value)}
                disabled={candidates.length === 0}>
                <option value="">{candidates.length === 0 ? 'Aucun agent disponible' : '— Choisir un agent —'}</option>
                {candidates.map((agent) => (
                  <option key={agent.id} value={agent.id}>{agent.name} ({agent.email})</option>
                ))}
              </select>
            </div>
            <button type="button" className="btn-primary" disabled={!agentId || busy} onClick={add}>
              {busy ? <Spinner className="h-4 w-4" /> : <UserPlus aria-hidden="true" />}
              Rattacher
            </button>
          </div>
          {agents.length === 0 && (
            <p className="text-xs text-fg-subtle">
              Aucun compte AGENT : créez-en un dans la page Utilisateurs.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
