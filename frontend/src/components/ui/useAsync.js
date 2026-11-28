import { useCallback, useEffect, useRef, useState } from 'react';
import { describeError } from '../../claims/errors';

/**
 * Charge une donnée asynchrone : { data, error, loading, reload }.
 * `loader` est relancé quand `deps` changent ; une réponse arrivée après démontage ou après un
 * nouveau chargement est ignorée. `error` = message lisible (describeError).
 */
export function useAsync(loader, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const run = useRef(0);

  const reload = useCallback(async () => {
    const id = ++run.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await loader();
      if (id === run.current) setState({ data, error: null, loading: false });
    } catch (err) {
      if (id === run.current) setState({ data: null, error: describeError(err), loading: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    reload();
    return () => {
      run.current += 1;
    };
  }, [reload]);

  return { ...state, reload };
}
