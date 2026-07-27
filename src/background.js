/**
 * background.js — processo di sfondo, compilato in due formati:
 *
 *   Chrome  service worker (modulo ES)  → dist/chrome/background.js
 *   Safari  event page non persistente  → dist/safari/background.js  (IIFE)
 *
 * La differenza è solo di confezionamento: qui non si presuppone né DOM né
 * persistenza, quindi lo stesso sorgente vale per entrambi. I listener sono
 * registrati al primo livello del file, mai dentro una callback asincrona:
 * altrimenti l'evento che risveglia il processo andrebbe perso.
 */

import { api, hasNotifications } from "./api.js";
import {
  sendPdf,
  isPaired,
  getFolderName,
  setFolderName,
  pairDevice,
  unpairDevice,
  pushLog,
  readLog,
} from "./rm.js";

const MAX_BYTES = 200 * 1024 * 1024; // oltre, il cloud rifiuta comunque

/* ------------------------------------------------------- riconoscimento */

/** Euristica sull'URL: serve solo a decidere cosa mostrare, non cosa inviare. */
export function looksLikePdf(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return false;
    if (/\.pdf$/i.test(u.pathname)) return true;
    if (/\.pdf(\?|#|$)/i.test(url)) return true;
    /* Molti repository servono PDF da endpoint senza estensione. */
    if (/(^|\/)(pdf|download|fulltext)(\/|$)/i.test(u.pathname)) return true;
    return false;
  } catch {
    return false;
  }
}

/** Nome documento: intestazione HTTP, poi URL, poi titolo della scheda. */
function documentName(headers, url, fallback) {
  let name = "";

  const cd = headers.get("content-disposition") || "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  const plain = /filename="?([^";]+)"?/i.exec(cd);
  if (star) name = decodeURIComponent(star[1]);
  else if (plain) name = plain[1];

  if (!name) {
    try {
      name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
    } catch {
      /* URL malformato: si passa al fallback */
    }
  }
  if (!name || name === "pdf") name = fallback || "documento";

  return name
    .replace(/\.pdf$/i, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120) || "documento";
}

/* ------------------------------------------------------------- download */

/**
 * Scarica il PDF nella memoria del processo di sfondo.
 * `credentials: "include"` fa viaggiare i cookie della sessione: senza, i PDF
 * dietro login (riviste, registro elettronico, portali) tornerebbero 403.
 */
async function fetchPdf(url, fallbackName) {
  const res = await fetch(url, { credentials: "include", redirect: "follow" });
  if (!res.ok) throw new Error(`Il server ha risposto ${res.status}.`);

  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength === 0) throw new Error("Risposta vuota.");
  if (buf.byteLength > MAX_BYTES) throw new Error("Il file supera 200 MB.");

  /* Verifica sulla firma del file, non sul content-type: alcuni server
     dichiarano application/octet-stream anche per i PDF. */
  const magic = String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
  if (magic !== "%PDF") throw new Error("Il collegamento non restituisce un PDF.");

  return { bytes: buf, name: documentName(res.headers, url, fallbackName) };
}

/* ----------------------------------------------------------- feedback UI */

/* Le API di contorno hanno coperture diverse fra i due browser: su Safari il
   badge esiste ma le notifiche no. Tutto ciò che è accessorio passa di qui e
   degrada in silenzio invece di far fallire l'invio. */

function badge(text, color) {
  try {
    api.action?.setBadgeText?.({ text });
    if (color) api.action?.setBadgeBackgroundColor?.({ color });
  } catch {
    /* nessun badge su questa piattaforma */
  }
}

/**
 * Comunica l'esito.
 *
 * Chrome: notifica di sistema.
 * Safari: l'API notifications non è implementata, quindi si ripiega sul
 * suggerimento dell'icona nella barra e su un esito depositato in storage, che
 * il popup mostra in testa se recente. Meno immediato, ma nulla va perduto.
 */
async function report(title, message) {
  await api.storage.local.set({ lastResult: { title, message, at: Date.now() } });

  if (hasNotifications) {
    try {
      api.notifications.create({
        type: "basic",
        iconUrl: "icons/icon128.png",
        title,
        message,
      });
      return;
    } catch {
      /* si prosegue col ripiego */
    }
  }

  try {
    api.action?.setTitle?.({ title: `${title} — ${message}` });
    setTimeout(
      () => api.action?.setTitle?.({ title: "Invia questo PDF al reMarkable" }),
      15000,
    );
  } catch {
    /* resta comunque lastResult in storage */
  }
}

/** Su Safari openOptionsPage non è sempre disponibile: si apre la scheda. */
function openOptions() {
  try {
    if (api.runtime.openOptionsPage) {
      api.runtime.openOptionsPage();
      return;
    }
  } catch {
    /* ripiego qui sotto */
  }
  api.tabs?.create?.({ url: api.runtime.getURL("options.html") });
}

/* -------------------------------------------------------------- pipeline */

export async function handleSend(url, fallbackName) {
  if (!(await isPaired())) {
    await report(
      "ReadIT non è abbinato",
      "Apri le opzioni e inserisci il codice del tuo reMarkable.",
    );
    openOptions();
    return { ok: false, error: "not-paired" };
  }

  badge("…", "#4A4A4C");
  try {
    const { bytes, name } = await fetchPdf(url, fallbackName);
    const result = await sendPdf(bytes, name);

    badge("✓", "#1F7A4D");
    setTimeout(() => badge(""), 4000);
    await pushLog({ name, ok: true, url });
    await report("Inviato al reMarkable", `${name} → ${result.folder}`);
    return { ok: true, name, folder: result.folder };
  } catch (err) {
    badge("!", "#B03030");
    setTimeout(() => badge(""), 6000);
    const msg = err?.message ?? String(err);
    await pushLog({ name: fallbackName || url, ok: false, error: msg, url });
    await report(err.partial ? "Inviato, ma nella root" : "Invio non riuscito", msg);
    return { ok: false, error: msg };
  }
}

/* ------------------------------------------------------------------ menu */

const MENU_LINK = "readit-link";
const MENU_PAGE = "readit-page";

async function buildMenus() {
  if (!api.contextMenus) return; // su iOS i menu contestuali non esistono
  const folder = await getFolderName();
  await api.contextMenus.removeAll();
  api.contextMenus.create({
    id: MENU_LINK,
    title: `Invia questo PDF a ${folder}`,
    contexts: ["link"],
    targetUrlPatterns: [
      "*://*/*.pdf",
      "*://*/*.pdf?*",
      "*://*/*.PDF",
      "*://*/*pdf*",
    ],
  });
  api.contextMenus.create({
    id: MENU_PAGE,
    title: `Invia questa pagina a ${folder}`,
    contexts: ["page"],
    documentUrlPatterns: ["*://*/*.pdf", "*://*/*.pdf?*", "*://*/*.PDF"],
  });
}

api.runtime.onInstalled.addListener(buildMenus);
api.runtime.onStartup?.addListener?.(buildMenus);

api.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.folderName) buildMenus();
});

api.contextMenus?.onClicked.addListener((info, tab) => {
  const url = info.menuItemId === MENU_LINK ? info.linkUrl : info.pageUrl;
  if (url) handleSend(url, info.selectionText || tab?.title);
});

/* ------------------------------------------------------ messaggi dalla UI */

const routes = {
  send: (m) => handleSend(m.url, m.name),
  pair: async (m) => {
    await pairDevice(m.code);
    await buildMenus();
    return { ok: true };
  },
  unpair: async () => {
    await unpairDevice();
    return { ok: true };
  },
  "set-folder": async (m) => ({ ok: true, folder: await setFolderName(m.folder) }),
  "get-folder": async () => ({ ok: true, folder: await getFolderName() }),
  log: async () => ({ ok: true, log: await readLog() }),
};

api.runtime.onMessage.addListener((msg, _sender, respond) => {
  const route = routes[msg?.type];
  if (!route) return false;

  Promise.resolve(route(msg))
    .then(respond)
    .catch((err) => respond({ ok: false, error: err?.message ?? String(err) }));
  return true; // risposta asincrona
});
