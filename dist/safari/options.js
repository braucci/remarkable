/* options.js — tutta la logica sta nel processo di sfondo: qui solo il modulo. */

const api = globalThis.browser ?? globalThis.chrome;

const $ = (id) => document.getElementById(id);

function say(el, text, kind) {
  el.textContent = text;
  el.className = `message${kind ? " " + kind : ""}`;
}

function flash() {
  const f = $("flash");
  f.classList.remove("fire");
  void f.offsetWidth;
  f.classList.add("fire");
}

async function refresh() {
  const { deviceToken } = await api.storage.local.get("deviceToken");
  const st = $("status");
  st.textContent = deviceToken ? "abbinato" : "non abbinato";
  st.className = `status ${deviceToken ? "on" : "off"}`;
  $("pairing").hidden = Boolean(deviceToken);
  $("paired").hidden = !deviceToken;

  const folder = await api.runtime.sendMessage({ type: "get-folder" });
  $("folder").value = folder?.folder ?? "ReadIT";

  const res = await api.runtime.sendMessage({ type: "log" });
  const ul = $("history");
  ul.textContent = "";
  for (const item of res?.log ?? []) {
    const li = document.createElement("li");

    const tick = document.createElement("span");
    tick.className = `tick ${item.ok ? "ok" : "err"}`;
    tick.textContent = item.ok ? "✓" : "✕";

    const who = document.createElement("span");
    who.className = "who";
    who.textContent = item.name;

    const when = document.createElement("span");
    when.className = "meta";
    when.style.marginLeft = "auto";
    when.style.fontFamily = "var(--mono)";
    when.style.fontSize = "10px";
    when.style.color = "var(--graphite)";
    when.textContent = new Date(item.at).toLocaleString("it-IT", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });

    li.append(tick, who, when);
    ul.append(li);
  }
  if (!ul.children.length) {
    const li = document.createElement("li");
    li.textContent = "Ancora nessun documento inviato.";
    li.style.color = "var(--graphite)";
    ul.append(li);
  }
}

$("pair").addEventListener("click", async () => {
  const code = $("code").value.trim();
  const btn = $("pair");
  btn.disabled = true;
  say($("pairMsg"), "collegamento in corso…");

  const res = await api.runtime.sendMessage({ type: "pair", code });
  btn.disabled = false;

  if (res?.ok) {
    $("code").value = "";
    flash();
    say($("pairMsg"), "dispositivo abbinato", "ok");
    refresh();
  } else {
    say($("pairMsg"), res?.error ?? "abbinamento non riuscito", "err");
  }
});

$("code").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("pair").click();
});

$("unpair").addEventListener("click", async () => {
  await api.runtime.sendMessage({ type: "unpair" });
  refresh();
});

$("saveFolder").addEventListener("click", async () => {
  const res = await api.runtime.sendMessage({
    type: "set-folder",
    folder: $("folder").value,
  });
  if (res?.ok) {
    $("folder").value = res.folder;
    say($("folderMsg"), `i prossimi invii finiranno in ${res.folder}`, "ok");
  } else {
    say($("folderMsg"), res?.error ?? "non salvato", "err");
  }
});

refresh();
