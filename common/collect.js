/* collect.js — iniettato al volo nella scheda attiva.
 *
 * È un file e non una funzione passata a executeScript({ func }) perché la
 * serializzazione della funzione non è ugualmente affidabile sui due browser.
 * Passare un file lo è: il valore restituito è quello dell'ultima espressione,
 * cioè l'array prodotto dalla funzione anonima qui sotto.
 *
 * Non tocca la pagina: la legge e basta.
 */
(() => {
  const seen = new Map();
  for (const a of document.querySelectorAll("a[href]")) {
    const href = a.href;
    if (!/^https?:/i.test(href)) continue;
    if (!/\.pdf($|\?|#)/i.test(href) && !/\/pdf(\/|$)/i.test(href)) continue;
    if (!seen.has(href)) seen.set(href, (a.textContent || "").trim().slice(0, 90));
  }
  return [...seen].map(([url, text]) => ({ url, text }));
})();
