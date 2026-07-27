/* Carica il bundle in un contesto privo di `document` e `window`, come il
   service worker di Chrome, con le API chrome sostituite da stub.
   Serve a intercettare subito gli errori che altrimenti si vedrebbero solo
   nella console di chrome://extensions. */

const store = {};
const listeners = [];

globalThis.chrome = {
  runtime: {
    onInstalled: { addListener: (f) => listeners.push(["installed", f]) },
    onStartup: { addListener: (f) => listeners.push(["startup", f]) },
    onMessage: { addListener: (f) => listeners.push(["message", f]) },
    openOptionsPage: () => {},
  },
  storage: {
    local: {
      get: async (k) => {
        const keys = Array.isArray(k) ? k : [k];
        return Object.fromEntries(keys.map((x) => [x, store[x]]));
      },
      set: async (o) => Object.assign(store, o),
      remove: async (k) => (Array.isArray(k) ? k : [k]).forEach((x) => delete store[x]),
    },
    onChanged: { addListener: () => {} },
  },
  contextMenus: {
    create: () => {},
    removeAll: async () => {},
    onClicked: { addListener: () => {} },
  },
  action: { setBadgeText: () => {}, setBadgeBackgroundColor: () => {} },
  notifications: { create: () => {} },
};

const mod = await import("../dist/chrome/background.js");

const checks = [
  ["https://arxiv.org/pdf/2401.01234", true],
  ["https://sito.it/doc/relazione.pdf", true],
  ["https://sito.it/file.pdf?token=abc", true],
  ["https://sito.it/articolo.html", false],
  ["chrome://extensions", false],
];

let bad = 0;
for (const [url, expected] of checks) {
  const got = mod.looksLikePdf(url);
  if (got !== expected) {
    console.error(`  ✕ looksLikePdf(${url}) = ${got}, atteso ${expected}`);
    bad++;
  }
}

/* Simula l'evento di installazione: costruisce i menu contestuali. */
for (const [name, fn] of listeners) {
  if (name === "installed") await fn();
}

console.log(bad === 0 ? "✓ bundle caricato, euristica corretta, menu costruiti" : `✕ ${bad} controlli falliti`);
process.exit(bad === 0 ? 0 : 1);
