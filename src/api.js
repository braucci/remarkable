/**
 * api.js — un solo namespace per due browser.
 *
 * Safari espone `browser` (metodi che restituiscono promise, come da standard
 * WebExtensions) e in più `chrome` come alias di compatibilità. Chrome espone
 * solo `chrome`, che da MV3 restituisce anch'esso promise.
 *
 * Preferire `browser` quando c'è significa avere promise garantite ovunque,
 * senza doppiare ogni chiamata fra callback e await.
 */
export const api = globalThis.browser ?? globalThis.chrome;

/** Vero su Chrome, falso su Safari: serve a scegliere i ripieghi, non a fare rami di logica. */
export const hasNotifications = Boolean(api?.notifications?.create);
