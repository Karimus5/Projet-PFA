import { API_URL } from '../config';
import { tokenStorage } from '../auth/tokenStorage';
import { ApiError, defaultMessage, reportUnauthorized } from './client';

/**
 * Découpe un flux SSE (text/event-stream) en événements. Tolère \n, \r\n et des morceaux coupés
 * n'importe où. Les commentaires (« : ping ») sont signalés à part (signal de présence).
 */
export class SseParser {
  constructor() {
    this.buffer = '';
    this.name = null;
    this.data = [];
  }

  /** Ajoute un morceau de texte ; renvoie les événements complets : [{ event, data, comment }]. */
  push(chunk) {
    this.buffer += chunk;
    const events = [];
    let index;
    // eslint-disable-next-line no-cond-assign
    while ((index = this.buffer.search(/\r\n|\n|\r/)) >= 0) {
      const line = this.buffer.slice(0, index);
      const separator = this.buffer.startsWith('\r\n', index) ? 2 : 1;
      this.buffer = this.buffer.slice(index + separator);
      if (line === '') {
        if (this.name !== null || this.data.length > 0) {
          events.push({ event: this.name ?? 'message', data: this.data.join('\n'), comment: false });
        }
        this.name = null;
        this.data = [];
      } else if (line.startsWith(':')) {
        events.push({ event: null, data: line.slice(1).trim(), comment: true });
      } else {
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') this.name = value;
        else if (field === 'data') this.data.push(value);
      }
    }
    return events;
  }
}

/**
 * Ouvre le flux en direct d'une réclamation (GET /api/claims/{id}/stream, via la gateway) avec
 * fetch : le jeton part dans l'en-tête Authorization, JAMAIS dans l'URL (EventSource ne permet
 * pas d'en-tête). Appelle onEvent({ event, data }) pour chaque événement (data = JSON décodé ou
 * null) et onPing() pour chaque signal de présence.
 *
 * Résout quand le serveur ferme le flux, avec le nom du dernier événement reçu. Rejette avec
 * une ApiError si l'ouverture est refusée (401 → déconnexion centralisée, 404 → réclamation non
 * visible, 503...), ou avec l'erreur réseau. Une interruption par `signal` résout avec 'aborted'.
 */
export async function openClaimStream(claimId, { signal, onEvent, onPing } = {}) {
  const token = tokenStorage.get();
  const headers = { Accept: 'text/event-stream, application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${API_URL}/api/claims/${claimId}/stream`, { headers, signal, cache: 'no-store' });
  } catch (err) {
    if (signal?.aborted) return 'aborted';
    throw new ApiError(0, defaultMessage(0));
  }

  if (!response.ok) {
    let message = defaultMessage(response.status);
    try {
      const body = JSON.parse(await response.text());
      if (body?.message) message = body.message;
    } catch {
      // corps absent ou non JSON
    }
    if (response.status === 401 && token) reportUnauthorized();
    throw new ApiError(response.status, message);
  }

  const reader = response.body?.getReader?.();
  if (!reader) throw new ApiError(0, 'Flux non pris en charge par ce navigateur.');
  const decoder = new TextDecoder();
  const parser = new SseParser();
  let last = null;
  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const item of parser.push(typeof value === 'string' ? value : decoder.decode(value, { stream: true }))) {
        if (item.comment) {
          onPing?.();
          continue;
        }
        let data = null;
        try {
          data = item.data ? JSON.parse(item.data) : null;
        } catch {
          data = null;
        }
        last = item.event;
        onEvent?.({ event: item.event, data });
      }
    }
  } catch (err) {
    if (signal?.aborted) return 'aborted';
    throw err;
  } finally {
    try {
      reader.releaseLock?.();
    } catch {
      // déjà libéré
    }
  }
  return last;
}
