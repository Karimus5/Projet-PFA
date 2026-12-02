import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Délai des findBy / waitFor : 1 s par défaut, parfois dépassé par le premier chargement d'une page
// différée (React.lazy) quand les fichiers de test tournent en parallèle. Un échec réel échoue
// toujours, seulement plus tard.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
