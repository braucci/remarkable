# ReadIT — invia i PDF del browser al reMarkable

Estensione che intercetta un PDF trovato navigando e, invece di scaricarlo, lo
deposita nella cartella **ReadIT** del tuo reMarkable. Un solo sorgente, due
pacchetti: **Chrome** e **Safari**.

---

## 1. Come funziona, in breve

Non esiste una API pubblica del reMarkable: quella usata dall'app desktop è
documentata solo per reverse engineering. Il progetto si appoggia a
[`rmapi-js`](https://github.com/erikbrinkman/rmapi-js), che ne offre una
implementazione JavaScript, quindi utilizzabile dentro il browser senza alcun
programma di supporto sul computer.

```
   pagina web
       │  clic (popup o tasto destro)
       ▼
processo di sfondo ──fetch(url, cookie inclusi)──►  server del PDF
       │                                               │
       │  ◄─────────────── bytes del PDF ──────────────┘
       │
       ├─ controllo firma "%PDF"
       ├─ uploadPdf(nome, bytes)      → arriva nella root del cloud
       └─ move(hash, idCartella)      → finisce in ReadIT
```

Due passaggi e non uno perché l'endpoint semplice di upload — l'unico
compatibile con lo schema 4 del cloud attuale — non accetta una destinazione:
deposita sempre nella radice. Lo spostamento avviene poi sull'indice
sincronizzato, una struttura a hash con controllo *ottimistico* della
concorrenza: se il tablet sta sincronizzando nello stesso istante la generazione
cambia e la `move` fallisce, per cui viene ritentata quattro volte con attesa
crescente. Se anche l'ultimo tentativo fallisce il documento resta caricato,
solo nella root: si avvisa l'utente, non si perde nulla.

Il lavoro sta nel processo di sfondo e non nel popup, che viene distrutto
nell'istante in cui si chiude e interromperebbe l'upload a metà.

### Cosa viene conservato

| Chiave | Contenuto |
|---|---|
| `deviceToken` | credenziale permanente del dispositivo |
| `sessionToken` | token di sessione, rinnovato ogni 6 ore |
| `folderId` | uuid della cartella, in cache |
| `lastResult` | esito dell'ultimo invio, per il popup di Safari |
| `log` | ultimi 20 invii |

Il device token non viene mai inviato altrove che a `*.remarkable.com`. Il PDF
transita solo dal browser al cloud reMarkable: nessun server intermedio.

---

## 2. Struttura dei file

```
readit-remarkable/
├── dist/
│   ├── chrome/           ← pronta: si carica in chrome://extensions
│   └── safari/           ← pronta: input di safari-web-extension-converter
├── common/               ← interfaccia, identica sui due browser
│   ├── popup.html/.js  options.html/.js  ui.css  collect.js  icons/
├── src/
│   ├── background.js     ← processo di sfondo
│   ├── rm.js             ← accesso al cloud reMarkable
│   └── api.js            ← shim del namespace (browser | chrome)
├── manifest.base.json    ← parte comune; build.mjs ne deriva i due manifest
├── build.mjs
├── test/
│   ├── load.mjs          ← il bundle Chrome si carica senza `document`?
│   ├── send.mjs          ← gli errori risalgono come valori?
│   └── safari.mjs        ← il bundle Safari gira con `browser.*` e senza notifiche?
└── package.json
```

Le due cartelle in `dist/` sono già compilate: **per usare l'estensione non
serve installare Node**, che occorre solo per modificare `src/`.

---

## 3. Chrome

1. Apri `chrome://extensions`, attiva **Modalità sviluppatore**.
2. **Carica estensione non pacchettizzata** → seleziona `dist/chrome`.
3. Fissa l'icona alla barra (icona del puzzle → spilla).

Vale identico per Chromium, Brave, Edge, Vivaldi.

## 4. Safari

Safari accetta le stesse WebExtension, ma non le carica da una cartella: vanno
incapsulate in una app macOS. Serve quindi **macOS con Xcode installato** — la
compilazione non è possibile da Linux.

### 4.1 Conversione

```bash
xcrun safari-web-extension-converter dist/safari \
      --project-location ~/Sviluppo/ReadIT \
      --app-name "ReadIT" \
      --bundle-identifier net.raucci.readit \
      --macos-only \
      --no-prompt
```

Il comando genera un progetto Xcode con due target: l'app contenitore (una
finestra con poco più di un pulsante) e l'estensione vera e propria. Il
convertitore segnala le API che ritiene incompatibili: su questo pacchetto non
deve segnalare nulla, perché le incompatibilità sono già state rimosse.

### 4.2 Compilazione e prova

1. Apri il progetto, seleziona lo schema **ReadIT (macOS)**, `⌘R`.
2. L'app si avvia e rimanda alle impostazioni di Safari.
3. In Safari: **Impostazioni → Avanzate → Mostra funzionalità per sviluppatori
   web**, poi **Sviluppo → Consenti estensioni non firmate**. Va rifatto a ogni
   riavvio di Safari finché l'app non è firmata con un Developer ID.
4. **Impostazioni → Estensioni**, spunta ReadIT.
5. Clic sull'icona nella barra → **Modifica autorizzazioni** → *Consenti su ogni
   sito web*.

Il quinto passo non è facoltativo. Chrome concede i permessi host dichiarati nel
manifest all'installazione; Safari li tratta come una richiesta che l'utente
autorizza sito per sito, e senza autorizzazione la `fetch` verso il server del
PDF viene bloccata.

### 4.3 Distribuzione

Per usarla senza riabilitare le estensioni non firmate a ogni avvio serve
firmare l'app con un Developer ID (99 €/anno) e notarizzarla, oppure pubblicarla
sul Mac App Store. Per uso personale l'estensione non firmata funziona
perfettamente: va solo riautorizzata dopo ogni riavvio di Safari.

### 4.4 Cosa cambia davvero fra i due pacchetti

Le differenze sono quattro e sono tutte gestite da `build.mjs`, non a mano:

| | Chrome | Safari |
|---|---|---|
| processo di sfondo | service worker | event page non persistente |
| formato del bundle | modulo ES | script classico (IIFE) |
| notifiche di sistema | `notifications` | API assente: si ripiega sul badge, sul suggerimento dell'icona e su un avviso in testa al popup |
| namespace | `chrome.*` | `browser.*` (promise native) |

La scelta della event page su Safari è deliberata. Quando nel manifest compaiono
sia `scripts` sia `service_worker`, Safari preferisce `scripts`, a meno di
`preferred_environment`; e la event page ha un vantaggio pratico non piccolo,
cioè si ispeziona dal menu **Sviluppo → Web Extension Background Content**,
mentre i service worker di Safari hanno da anni problemi noti di debug. Una
event page però carica script classici: da qui il bundle in formato IIFE.

Un quinto punto non appare nel manifest ma nel codice: `executeScript` riceve un
**file** (`collect.js`) e non una funzione, perché la serializzazione di
`func:` non è ugualmente affidabile sui due motori.

---

## 5. Abbinamento al tuo account

1. Popup → **Opzioni**.
2. Vai su <https://my.remarkable.com/device/browser/connect> e accedi.
3. Copia il codice di **8 caratteri**: è monouso e scade in pochi minuti.
4. Incollalo e premi **Abbina**.

Da lì in poi l'estensione possiede un device token permanente. Per revocarlo:
*Rimuovi collegamento* nelle opzioni, oppure la pagina dei dispositivi del tuo
account reMarkable. I due pacchetti hanno archivi separati: vanno abbinati
entrambi, e su ciascun browser una volta sola.

## 6. Uso quotidiano

- **La scheda mostra un PDF** → clic sull'icona → la prima riga è il documento
  aperto.
- **La pagina contiene link a PDF** → clic sull'icona → sono elencati tutti.
- **Tasto destro su un link** → *Invia questo PDF a ReadIT*.

Il badge segue l'operazione: `…` in corso, `✓` completata, `!` fallita. Su
Chrome arriva anche una notifica di sistema; su Safari l'esito compare in testa
al popup se lo riapri entro un minuto e mezzo.

Il nome del documento viene ricavato in quest'ordine: intestazione
`Content-Disposition`, ultimo segmento dell'URL, titolo della scheda. Viene
ripulito dai caratteri che il reMarkable non accetta e troncato a 120 caratteri.

### PDF dietro autenticazione

La `fetch` viaggia con `credentials: "include"`, quindi porta i cookie di
sessione del sito: articoli di riviste in abbonamento, portali della scuola e
registri elettronici funzionano finché la sessione nel browser è attiva. Su
Safari questo dipende anche dall'autorizzazione host concessa al punto 4.2.

Non funzionano invece i PDF generati da una POST o protetti da token monouso già
consumato: il server risponde con una pagina HTML e l'estensione lo dice, perché
controlla la firma `%PDF` dei primi quattro byte invece di fidarsi del
`Content-Type`.

## 7. Modificare e ricompilare

```bash
npm install       # solo la prima volta
npm run build     # src/ + common/ → dist/chrome e dist/safari
npm test          # i tre controlli in test/
```

Dopo una build: su Chrome premi la freccia di ricarica in `chrome://extensions`;
su Safari ricompila da Xcode (`⌘R`), perché il pacchetto è dentro l'app.

Log: su Chrome *Ispeziona visualizzazioni → service worker*; su Safari
*Sviluppo → Web Extension Background Content → ReadIT*.

## 8. Se qualcosa non va

| Sintomo | Causa probabile |
|---|---|
| «Il codice deve avere 8 caratteri» | il codice contiene spazi, o è scaduto: generane un altro |
| «Il collegamento non restituisce un PDF» | il link porta a una pagina intermedia; apri il PDF e invialo dalla scheda |
| «Il server ha risposto 403» | sessione mancante, oppure su Safari permesso host non concesso |
| «Caricato, ma non spostato in ReadIT» | conflitto di sincronizzazione: il file è nella root del tablet |
| Il popup non elenca nulla su una scheda PDF | il visualizzatore PDF integrato non consente l'iniezione: usa la prima riga o il tasto destro |
| Su Safari l'estensione sparisce dopo un riavvio | *Sviluppo → Consenti estensioni non firmate* va riattivato |
| Errori di autenticazione improvvisi | token revocato dall'account: rimuovi il collegamento e riabbina |

## 9. Limiti da tenere presenti

Le API su cui poggia il progetto non sono pubbliche né supportate: reMarkable
può cambiarle senza preavviso, e in quel caso serve aggiornare la libreria
(`npm update rmapi-js && npm run build`). Il tetto per file è 200 MB. Sono
trattati i PDF; gli EPUB sarebbero banali da aggiungere, perché `rmapi-js`
espone `uploadEpub` con la stessa firma.

Il pacchetto Safari è pensato per macOS. Su iOS e iPadOS lo stesso codice
girerebbe, ma mancano i menu contestuali e il badge, e l'unico punto di accesso
resterebbe il popup: prima di provarci conviene togliere `--macos-only` dalla
conversione e mettere in conto qualche aggiustamento all'interfaccia.
