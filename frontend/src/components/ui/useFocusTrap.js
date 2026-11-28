import { useEffect } from 'react';

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])', 'select:not([disabled])',
  'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Piège de focus pour un calque modal (modale, menu mobile) :
 * - à l'ouverture, focus sur `initialFocus` (sinon le premier élément focalisable, sinon le conteneur) ;
 * - Tab / Maj+Tab bouclent à l'intérieur du conteneur ;
 * - Échap appelle `onEscape` ;
 * - à la fermeture, le focus revient à l'élément qui l'avait avant (le bouton d'ouverture).
 */
export function useFocusTrap(containerRef, active, { onEscape, initialFocus } = {}) {
  useEffect(() => {
    if (!active) return undefined;
    const container = containerRef.current;
    if (!container) return undefined;
    const previous = document.activeElement;

    const focusables = () => [...container.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[inert]'));
    const target = initialFocus?.current ?? focusables()[0] ?? container;
    target.focus();

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onEscape?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === container)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    container.addEventListener('keydown', onKeyDown);
    return () => {
      container.removeEventListener('keydown', onKeyDown);
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus();
    };
    // onEscape et initialFocus sont lus à l'ouverture seulement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, containerRef]);
}
