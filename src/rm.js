/**
 * rm.js — strato di accesso al reMarkable Cloud.
 *
 * Incapsula la libreria rmapi-js (reverse engineering delle API non pubbliche
 * di reMarkable) e riduce tutto a tre operazioni:
 *
 *   pairDevice(code)  registrazione una tantum -> device token permanente
 *   getApi()          device token -> session token (breve durata) -> client
 *   sendPdf(bytes)    upload nella root + spostamento nella cartella ReadIT
 *
 * Il device token è l'unico segreto persistente: vive in ext.storage.local
 * e non lascia mai il browser se non verso *.remarkable.com.
 */

import { api as ext } from "./api.js";

import { register, auth, session } from "rmapi-js";

const STORE = {
  DEVICE_TOKEN: "deviceToken",
  FOLDER_NAME: "folderName",
  FOLDER_ID: "folderId",
  SESSION: "sessionToken",
  SESSION_EXP: "sessionExpiry",
  LOG: "log",
};

export const DEFAULT_FOLDER = "ReadIT";

/* Il session token dura circa un giorno: lo rinnoviamo con largo margine. */
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;

/* ---------------------------------------------------------------- storage */

async function get(keys) {
  return ext.storage.local.get(keys);
}
async function set(obj) {
  return ext.storage.local.set(obj);
}

export async function isPaired() {
  const { [STORE.DEVICE_TOKEN]: t } = await get(STORE.DEVICE_TOKEN);
  return Boolean(t);
}

export async function getFolderName() {
  const { [STORE.FOLDER_NAME]: n } = await get(STORE.FOLDER_NAME);
  return n || DEFAULT_FOLDER;
}

export async function setFolderName(name) {
  const clean = (name || "").trim() || DEFAULT_FOLDER;
  /* Cambiare cartella invalida l'id memorizzato. */
  await set({ [STORE.FOLDER_NAME]: clean, [STORE.FOLDER_ID]: null });
  return clean;
}

/* ------------------------------------------------------------- pairing */

/**
 * Scambia il codice a 8 caratteri di my.remarkable.com con un device token.
 * Il codice è monouso e scade in pochi minuti.
 */
export async function pairDevice(code) {
  const clean = (code || "").trim().toLowerCase().replace(/\s+/g, "");
  if (clean.length !== 8) {
    throw new Error("Il codice deve avere 8 caratteri.");
  }
  const token = await register(clean, {
    deviceDesc: "browser-chrome",
  });
  await set({
    [STORE.DEVICE_TOKEN]: token,
    [STORE.SESSION]: null,
    [STORE.SESSION_EXP]: 0,
    [STORE.FOLDER_ID]: null,
  });
  return true;
}

export async function unpairDevice() {
  await ext.storage.local.remove([
    STORE.DEVICE_TOKEN,
    STORE.SESSION,
    STORE.SESSION_EXP,
    STORE.FOLDER_ID,
  ]);
}

/* --------------------------------------------------------------- client */

/**
 * Restituisce un client autenticato. Il service worker viene terminato di
 * continuo, quindi il session token è messo in cache: senza cache ogni invio
 * pagherebbe un round trip di autenticazione in più.
 */
export async function getApi() {
  const st = await get([STORE.DEVICE_TOKEN, STORE.SESSION, STORE.SESSION_EXP]);
  const device = st[STORE.DEVICE_TOKEN];
  if (!device) {
    throw new Error("Dispositivo non abbinato. Apri le opzioni dell'estensione.");
  }

  let token = st[STORE.SESSION];
  const exp = st[STORE.SESSION_EXP] || 0;

  if (!token || Date.now() > exp) {
    token = await auth(device);
    await set({ [STORE.SESSION]: token, [STORE.SESSION_EXP]: Date.now() + SESSION_TTL_MS });
  }
  return session(token);
}

/* --------------------------------------------------------------- cartella */

/**
 * Id della cartella di destinazione, creandola se non esiste.
 * L'id è un uuid4 stabile: lo teniamo in cache e lo rivalidiamo solo se
 * un'operazione successiva fallisce.
 */
export async function ensureFolder(api, name) {
  const cached = (await get(STORE.FOLDER_ID))[STORE.FOLDER_ID];
  if (cached) return cached;

  const items = await api.listItems(true);
  const hit = items.find(
    (e) =>
      e.type === "CollectionType" &&
      e.visibleName === name &&
      e.parent !== "trash",
  );

  const id = hit ? hit.id : (await api.uploadFolder(name)).id;
  await set({ [STORE.FOLDER_ID]: id });
  return id;
}

/* ----------------------------------------------------------------- invio */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Carica il PDF e lo sposta nella cartella.
 *
 * L'upload usa l'endpoint "semplice" (compatibile con lo schema 4 del cloud),
 * che però deposita sempre nella root. Lo spostamento passa dalle API di basso
 * livello, che sono ottimistiche sulla concorrenza: se la generazione del root
 * index cambia sotto di noi (per esempio perché il tablet sta sincronizzando)
 * la move fallisce e va semplicemente ritentata.
 */
export async function sendPdf(bytes, visibleName) {
  const api = await getApi();
  const folderName = await getFolderName();

  const entry = await api.uploadPdf(visibleName, bytes);

  let folderId = await ensureFolder(api, folderName);
  let lastErr = null;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await api.move(entry.hash, folderId, true);
      return { id: entry.id, name: visibleName, folder: folderName };
    } catch (err) {
      lastErr = err;
      /* Cartella cancellata a mano dal tablet: ricostruiamola. */
      if (String(err).includes("404") || String(err).toLowerCase().includes("not found")) {
        await set({ [STORE.FOLDER_ID]: null });
        folderId = await ensureFolder(api, folderName);
      }
      await sleep(400 * (attempt + 1));
    }
  }

  /* Il documento è comunque sul tablet, solo nella root: non è una perdita. */
  const e = new Error(
    `Caricato, ma non spostato in ${folderName}: ${lastErr?.message ?? lastErr}`,
  );
  e.partial = true;
  throw e;
}

/* ------------------------------------------------------------------- log */

export async function pushLog(entry) {
  const { [STORE.LOG]: log = [] } = await get(STORE.LOG);
  log.unshift({ ...entry, at: Date.now() });
  await set({ [STORE.LOG]: log.slice(0, 20) });
}

export async function readLog() {
  const { [STORE.LOG]: log = [] } = await get(STORE.LOG);
  return log;
}
