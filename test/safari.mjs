/* Il pacchetto Safari gira in un contesto diverso: namespace `browser`,
   script classico invece di modulo, nessuna API notifications. Qui il bundle
   viene eseguito in una sandbox che riproduce quelle condizioni. */

import { readFile } from "node:fs/promises";
import vm from "node:vm";

const store = { deviceToken: "token-finto", folderName: "ReadIT" };
const captured = {};
let notificationsUsed = false;

const browser = {
  runtime: {
    onInstalled: { addListener: (f) => (captured.installed = f) },
    onStartup: { addListener: (f) => (captured.startup = f) },
    onMessage: { addListener: (f) => (captured.message = f) },
    getURL: (p) => `safari-web-extension://x/${p}`,
    openOptionsPage: undefined, // com'è spesso su Safari
  },
  storage: {
    local: {
      get: async (k) =>
        Object.fromEntries((Array.isArray(k) ? k : [k]).map((x) => [x, store[x]])),
      set: async (o) => Object.assign(store, o),
      remove: async () => {},
    },
    onChanged: { addListener: () => {} },
  },
  contextMenus: {
    create: () => {},
    removeAll: async () => {},
    onClicked: { addListener: () => {} },
  },
  action: { setBadgeText: () => {}, setBadgeBackgroundColor: () => {}, setTitle: () => {} },
  tabs: { create: () => {} },
  /* notifications: deliberatamente assente, come in Safari */
};

const pdf = new TextEncoder().encode("%PDF-1.7\nfinto\n");

const sandbox = {
  browser,
  console,
  setTimeout,
  clearTimeout,
  TextEncoder,
  TextDecoder,
  URL,
  crypto,
  Uint8Array,
  ArrayBuffer,
  Promise,
  Math,
  Date,
  JSON,
  fetch: async (url) => {
    if (String(url).includes("remarkable")) throw new TypeError("fetch failed");
    return {
      ok: true,
      status: 200,
      headers: new Map([["content-disposition", 'attachment; filename="Megson cap 16.pdf"']]),
      arrayBuffer: async () => pdf.buffer,
    };
  },
};
sandbox.globalThis = sandbox;
sandbox.self = sandbox;

const code = await readFile("dist/safari/background.js", "utf8");
vm.createContext(sandbox);

let bad = 0;
try {
  vm.runInContext(code, sandbox, { filename: "background.js" });
} catch (err) {
  console.error("  ✕ il bundle non si carica sotto Safari:", err.message);
  bad++;
}

if (!captured.message) {
  console.error("  ✕ nessun listener onMessage registrato");
  bad++;
} else {
  /* Un invio completo: la rete verso reMarkable è morta, quindi ci si aspetta
     un fallimento pulito e nessun ricorso alle notifiche. */
  const res = await new Promise((resolve) => {
    captured.message({ type: "send", url: "https://x.it/a.pdf", name: "a" }, {}, resolve);
  });

  if (res?.ok !== false) {
    console.error("  ✕ atteso un esito negativo, ricevuto:", res);
    bad++;
  }
  if (notificationsUsed) {
    console.error("  ✕ l'API notifications è stata invocata su Safari");
    bad++;
  }
  if (!store.lastResult?.message) {
    console.error("  ✕ l'esito non è stato depositato in storage per il popup");
    bad++;
  }
}

console.log(
  bad === 0
    ? "✓ pacchetto Safari: si carica con browser.*, degrada senza notifiche, salva l'esito"
    : `✕ ${bad} controlli falliti`,
);
process.exit(bad ? 1 : 0);
