const form = document.querySelector("form");
const saved = document.querySelector("#save-result");
const listStatus = document.querySelector("#list-result");
function status(el, text, error = false) {
  el.textContent = text;
  el.classList.toggle("error", error);
}
async function api(path, data) {
  const res = await fetch(
    path,
    data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {},
  );
  const body = await res.json();
  if (!res.ok) throw Error(body.error || "İstek başarısız.");
  return body;
}
async function refresh() {
  const profiles = await api("/api/profiles");
  const list = document.querySelector("#profiles");
  list.replaceChildren();
  document.querySelector("#count").textContent = "(" + profiles.length + ")";
  if (!profiles.length)
    list.textContent = "Henüz bir bağlantı profili eklenmedi.";
  for (const { profile, schemas } of profiles) {
    const entry = document.createElement("article");
    entry.className = "entry";
    const title = document.createElement("strong");
    title.textContent = profile;
    const names = document.createElement("span");
    names.className = "schemas";
    names.textContent = schemas.join(" · ");
    const test = document.createElement("button");
    test.textContent = "Bağlantıyı sına";
    test.setAttribute("aria-label", profile + " bağlantısını sına");
    const result = document.createElement("output");
    result.setAttribute("role", "status");
    test.onclick = async () => {
      test.disabled = true;
      status(result, "Oracle bağlantısı sınanıyor…");
      try {
        status(result, (await api("/api/profiles/test", { profile })).message);
      } catch (e) {
        status(result, e.message, true);
      } finally {
        test.disabled = false;
      }
    };
    entry.append(title, names, test, result);
    list.append(entry);
  }
}
const mode = document.querySelector("#secret-mode");
function changeMode() {
  const direct = mode.value === "password";
  form.elements.password.disabled = !direct;
  form.elements.passwordEnv.disabled = direct;
  document.querySelector("#direct-secret").hidden = !direct;
  document.querySelector("#env-secret").hidden = direct;
  if (!direct) form.elements.password.value = "";
}
mode.onchange = changeMode;
let suggested = "";
form.elements.profile.oninput = () => {
  const field = form.elements.passwordEnv;
  const next =
    "ORACLE_" +
    form.elements.profile.value
      .trim()
      .replace(/[^a-z0-9]/gi, "_")
      .toUpperCase() +
    "_PASSWORD";
  if (!field.value || field.value === suggested) field.value = next;
  suggested = next;
};
form.onsubmit = async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    const data = Object.fromEntries(
      [...new FormData(form)].map(([k, v]) => [
        k,
        k === "password" ? v : v.trim(),
      ]),
    );
    data.schemas = [...new Set(data.schemas.split(",").map((s) => s.trim()))];
    await api("/api/profiles", data);
    form.reset();
    changeMode();
    suggested = "";
    status(saved, data.profile + " kaydedildi.");
    await refresh();
    status(listStatus, "");
  } catch (e) {
    status(saved, e.message, true);
  } finally {
    button.disabled = false;
  }
};
refresh().catch((e) => status(listStatus, e.message, true));
