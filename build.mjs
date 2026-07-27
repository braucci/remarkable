/**
 * build.mjs — dallo stesso sorgente produce due estensioni.
 *
 *   dist/chrome   service worker, modulo ES, notifiche di sistema
 *   dist/safari   event page non persistente, script classico (IIFE)
 *
 * Le due differenze non sono capricci di packaging:
 *
 * 1. Formato. Chrome in MV3 accetta come processo di sfondo solo un service
 *    worker; Safari, quando nel manifest trova sia `scripts` sia
 *    `service_worker`, preferisce `scripts` — cioè una event page, che ha un
 *    DOM, si ispeziona dal menu Sviluppo e non soffre dei problemi noti di
 *    debug dei service worker. Una event page carica script classici, quindi
 *    per Safari il bundle va emesso come IIFE e non come modulo.
 *
 * 2. Permesso notifications. Safari non implementa l'API: dichiararlo
 *    farebbe comparire all'utente una richiesta per una funzione inesistente,
 *    quindi nel suo manifest il permesso non viene scritto affatto.
 */
import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";

const base = JSON.parse(await readFile("manifest.base.json", "utf8"));

const targets = [
  {
    name: "chrome",
    format: "esm",
    manifest: {
      ...base,
      minimum_chrome_version: "120",
      permissions: [...base.permissions, "notifications"],
      background: { service_worker: "background.js", type: "module" },
    },
  },
  {
    name: "safari",
    format: "iife",
    manifest: {
      ...base,
      background: { scripts: ["background.js"], persistent: false },
    },
  },
];

for (const t of targets) {
  const out = `dist/${t.name}`;
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });

  await cp("common", out, { recursive: true });

  await build({
    entryPoints: ["src/background.js"],
    bundle: true,
    format: t.format,
    platform: "browser",
    target: t.name === "safari" ? "safari16" : "chrome120",
    minify: false,        // leggibile: gli errori nella console restano sensati
    legalComments: "none",
    outfile: `${out}/background.js`,
  });

  await writeFile(`${out}/manifest.json`, JSON.stringify(t.manifest, null, 2) + "\n");
  console.log(`${out} pronta (${t.format})`);
}
