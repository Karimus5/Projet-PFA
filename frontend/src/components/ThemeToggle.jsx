import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { applyTheme, onSystemThemeChange, resolveTheme, setTheme } from '../theme/theme';

/** Bouton de bascule clair / sombre (dans l'en-tête). */
export default function ThemeToggle({ className = '' }) {
  const [theme, setThemeState] = useState(resolveTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(
    () => onSystemThemeChange((next) => setThemeState(next)),
    [],
  );

  const dark = theme === 'dark';
  const label = dark ? 'Activer le thème clair' : 'Activer le thème sombre';

  return (
    <button
      type="button"
      className={`btn-ghost btn-icon ${className}`}
      aria-label={label}
      title={label}
      onClick={() => {
        const next = dark ? 'light' : 'dark';
        setTheme(next);
        setThemeState(next);
      }}
    >
      {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </button>
  );
}
