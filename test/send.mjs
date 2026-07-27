/* Percorso completo dell'invio con la rete simulata:
   verifica che gli errori risalgano come valori, non come eccezioni. */
const store = { deviceToken: "token-finto", folderName: "ReadIT" };
globalThis.chrome = {
  runtime: { onInstalled:{addListener:()=>{}}, onStartup:{addListener:()=>{}},
             onMessage:{addListener:()=>{}}, openOptionsPage:()=>{} },
  storage: { local: {
      get: async (k) => Object.fromEntries((Array.isArray(k)?k:[k]).map(x=>[x,store[x]])),
      set: async (o) => Object.assign(store, o),
      remove: async () => {} }, onChanged:{addListener:()=>{}} },
  contextMenus: { create:()=>{}, removeAll:async()=>{}, onClicked:{addListener:()=>{}} },
  action: { setBadgeText:()=>{}, setBadgeBackgroundColor:()=>{} },
  notifications: { create:()=>{} },
};

const pdf = new TextEncoder().encode("%PDF-1.7\n% finto\n");
const html = new TextEncoder().encode("<html>non sono un pdf</html>");

globalThis.fetch = async (url) => {
  if (String(url).includes("remarkable")) throw new TypeError("fetch failed");
  const body = String(url).includes("finto.pdf") ? pdf : html;
  return { ok: true, status: 200,
    headers: new Map([["content-disposition",'attachment; filename="Prandtl — ala finita.pdf"']]),
    arrayBuffer: async () => body.buffer };
};
/* headers.get() su una Map funziona già */

const { handleSend } = await import("../dist/chrome/background.js");

const a = await handleSend("https://x.it/finto.pdf", "fallback");
const b = await handleSend("https://x.it/pagina.html", "fallback");

let bad = 0;
if (a.ok !== false || !/fetch|rete|failed/i.test(a.error)) { console.error("  ✕ errore di rete non gestito:", a); bad++; }
if (b.ok !== false || !/PDF/i.test(b.error)) { console.error("  ✕ contenuto non-PDF non riconosciuto:", b); bad++; }
console.log(bad === 0 ? "✓ errori gestiti: rete irraggiungibile e contenuto non PDF" : `✕ ${bad} falliti`);
process.exit(bad ? 1 : 0);
