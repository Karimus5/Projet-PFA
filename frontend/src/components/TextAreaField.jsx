/** Zone de texte avec libellé, compteur facultatif et message d'erreur associé (accessible). */
export default function TextAreaField({ id, label, error, hint, maxLength, value = '', className = '', rows = 4, ...props }) {
  const messageId = error ? `${id}-erreur` : hint ? `${id}-aide` : undefined;
  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="label">
          {label}
        </label>
        {maxLength && (
          <span className={`font-mono text-xs tabular-nums ${value.length > maxLength ? 'text-danger' : 'text-fg-subtle'}`}>
            {value.length} / {maxLength}
          </span>
        )}
      </div>
      <textarea
        id={id}
        name={id}
        rows={rows}
        value={value}
        className={`input ${error ? 'input-error' : ''}`}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={messageId}
        {...props}
      />
      {error ? (
        <p id={messageId} className="mt-1.5 text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={messageId} className="mt-1.5 text-xs text-fg-subtle">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
