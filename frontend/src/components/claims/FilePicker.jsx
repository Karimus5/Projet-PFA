import { FileImage, FileText, Upload, X } from 'lucide-react';
import { useState } from 'react';
import { ACCEPT, MAX_FILES_PER_CLAIM } from '../../claims/attachmentRules';
import { formatSize } from '../../utils/format';

/**
 * Sélection de fichiers (PDF, PNG, JPG ; 5 Mo ; 5 par réclamation) : zone cliquable ou glisser-déposer.
 * Le vrai <input type="file"> reste dans la page (visuellement masqué, focalisable au clavier :
 * la zone affiche alors l'anneau de focus). Les fichiers choisis sont gérés par le parent
 * (files / onChange) ; errors = messages de validateFiles.
 */
export default function FilePicker({ id, label, files, onChange, errors = [], alreadyAttached = 0, disabled }) {
  const remaining = MAX_FILES_PER_CLAIM - alreadyAttached;
  const [dragging, setDragging] = useState(false);

  function handleSelect(event) {
    const selected = Array.from(event.target.files ?? []);
    onChange([...files, ...selected]);
    event.target.value = ''; // permet de rechoisir le même fichier
  }

  function handleDrop(event) {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    onChange([...files, ...Array.from(event.dataTransfer.files ?? [])]);
  }

  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input
        id={id}
        type="file"
        multiple
        accept={ACCEPT}
        disabled={disabled}
        onChange={handleSelect}
        aria-describedby={`${id}-aide`}
        className="peer sr-only"
      />
      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center transition-colors
          peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring
          ${dragging ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface-2'} ${disabled ? 'opacity-60' : ''}`}
      >
        <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-full bg-surface text-accent shadow-card">
          <Upload className="size-4" />
        </span>
        <p className="text-sm text-fg">
          {/* Second libellé du même champ : cliquer ouvre le sélecteur de fichiers. */}
          <label htmlFor={id} aria-hidden="true" className={`font-medium text-accent ${disabled ? '' : 'cursor-pointer hover:underline'}`}>
            Choisir des fichiers
          </label>{' '}
          <span className="text-fg-muted">ou glissez-les ici</span>
        </p>
        <p id={`${id}-aide`} className="text-xs text-fg-subtle">
          PDF, PNG ou JPG · 5 Mo maximum par fichier · {remaining} fichier{remaining > 1 ? 's' : ''} au plus.
        </p>
      </div>

      {files.length > 0 && (
        <ul className="mt-3 space-y-2" aria-label="Fichiers sélectionnés">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex items-center gap-3 rounded-md border border-line bg-surface px-3 py-2 text-sm">
              {file.type === 'application/pdf'
                ? <FileText aria-hidden="true" className="size-4 shrink-0 text-fg-subtle" />
                : <FileImage aria-hidden="true" className="size-4 shrink-0 text-fg-subtle" />}
              <span className="min-w-0 flex-1 truncate text-fg">
                {file.name} <span className="font-mono text-xs text-fg-subtle">({formatSize(file.size)})</span>
              </span>
              <button
                type="button"
                className="btn-ghost btn-sm -my-1 text-danger"
                onClick={() => onChange(files.filter((_, i) => i !== index))}
                aria-label={`Retirer ${file.name}`}
              >
                <X aria-hidden="true" />
                <span className="hidden sm:inline">Retirer</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {errors.length > 0 && (
        <ul role="alert" className="mt-2 space-y-0.5 text-sm text-danger">
          {errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
