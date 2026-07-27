/* popup.js — vista sola. Trova i candidati e delega l'invio al processo di
   sfondo, che sopravvive alla chiusura del popup. */

const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);

/* Stessa euristica del processo di sfondo; qui serve solo a decidere cosa elencare. */
function looksLikePdf(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return false;
    return (
      /\.pdf$/i.test(u.pathname) ||
      /\.pdf(\?|#|$)/i.test(url) ||
      /(^|\/)(pdf|download|fulltext)(\/|$)/i.test(u.pathname)
    );
  } catch {
    return false;
  }
}

function host(url) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function fileLabel(url, fallback) {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
    if (last) return last.replace(/\.pdf$/i, "");
  } catch {
    /* niente */
  }
  return fallback || url;
}

function flash() {
  const f = $("flash");
  f.classList.remove("fire");
  void f.offsetWidth; /* forza il riavvio dell'animazione */
  f.classList.add("fire");
}

function section(title, items) {
  const frag = document.createDocumentFragment();

  const label = document.createElement("p");
  label.className = "label";
  label.textContent = title;
  frag.append(label);

  const list = document.createElement("ul");
  list.className = "rows";

  for (const it of items) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.className = "row";

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = it.label;

    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = it.meta;

    btn.append(name, meta);
    btn.addEventListener("click", () => send(btn, meta, it));
    li.append(btn);
    list.append(li);
  }

  frag.append(list);
  return frag;
}

async function send(btn, meta, item) {
  btn.disabled = true;
  const before = meta.textContent;
  meta.textContent = "invio in corso…";

  const res = await api.runtime.sendMessage({
    type: "send",
    url: item.url,
    name: item.label,
  });

  if (res?.ok) {
    flash();
    meta.textContent = `inviato → ${res.folder}`;
  } else {
    meta.textContent = res?.error ? `errore: ${res.error}` : "errore";
    btn.disabled = false;
    setTimeout(() => (meta.textContent = before), 6000);
  }
}

/* Su Safari non esistono notifiche di sistema: se un invio si è concluso da
   poco mentre il popup era chiuso, l'esito viene mostrato qui in testa. */
function recentResult(last) {
  if (!last || Date.now() - last.at > 90_000) return null;
  const p = document.createElement("p");
  p.className = "label";
  p.style.color = "var(--ink)";
  p.style.textTransform = "none";
  p.style.fontFamily = "var(--serif)";
  p.style.fontSize = "13px";
  p.style.letterSpacing = "normal";
  p.textContent = `${last.title}: ${last.message}`;
  return p;
}

async function main() {
  const { deviceToken, folderName, lastResult } = await api.storage.local.get([
    "deviceToken",
    "folderName",
    "lastResult",
  ]);
  const folder = folderName || "ReadIT";
  $("dest").textContent = `cartella ${folder}`;

  const st = $("status");
  st.textContent = deviceToken ? "abbinato" : "non abbinato";
  st.className = `status ${deviceToken ? "on" : "off"}`;

  $("opts").addEventListener("click", () => {
    if (api.runtime.openOptionsPage) api.runtime.openOptionsPage();
    else api.tabs.create({ url: api.runtime.getURL("options.html") });
    window.close();
  });

  const content = $("content");
  content.textContent = "";

  const recent = recentResult(lastResult);
  if (recent) content.append(recent);

  if (!deviceToken) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent =
      "Abbina prima il tuo reMarkable: apri le opzioni e inserisci il codice a 8 caratteri.";
    content.append(p);
    return;
  }

  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  let found = false;

  if (tab?.url && looksLikePdf(tab.url)) {
    content.append(
      section("Questa scheda", [
        {
          url: tab.url,
          label: fileLabel(tab.url, tab.title),
          meta: host(tab.url),
        },
      ]),
    );
    found = true;
  }

  let links = [];
  try {
    const res = await api.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["collect.js"],
    });
    links = res?.[0]?.result ?? [];
  } catch {
    /* pagina interna del browser, visualizzatore PDF, store, oppure permesso
       host non ancora concesso: si resta con la sola scheda corrente */
  }

  links = links.filter((l) => l.url !== tab?.url);

  if (links.length) {
    content.append(
      section(
        `Nella pagina (${links.length})`,
        links.map((l) => ({
          url: l.url,
          label: fileLabel(l.url, l.text),
          meta: host(l.url),
        })),
      ),
    );
    found = true;
  }

  if (!found) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent =
      "Nessun PDF in questa pagina. Puoi comunque usare il tasto destro su un collegamento.";
    content.append(p);
  }
}

main();
