const form = document.querySelector("form");
const saved = document.querySelector("#save-result");
const listStatus = document.querySelector("#list-result");
function status(el, text, error = false) {
  el.textContent = text;
  el.classList.toggle("error", error);
}
async function api(path, data, method = "POST") {
  const res = await fetch(
    path,
    data
      ? {
          method,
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
  document.dispatchEvent(new CustomEvent("profiles-updated", { detail: profiles }));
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
    const remove = document.createElement("button");
    remove.className = "danger";
    remove.textContent = "Sil";
    remove.setAttribute("aria-label", profile + " profilini sil");
    remove.onclick = async () => {
      if (!window.confirm(profile + " profili silinsin mi?")) return;
      remove.disabled = true;
      test.disabled = true;
      try {
        await api("/api/profiles", { profile }, "DELETE");
        status(listStatus, profile + " silindi.");
        await refresh();
      } catch (e) {
        status(result, e.message, true);
      } finally {
        remove.disabled = false;
        test.disabled = false;
      }
    };
    const buttons = document.createElement("div");
    buttons.className = "button-row";
    buttons.append(test, remove);
    entry.append(title, names, buttons, result);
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
const saveButton = form.querySelector("[type=submit]");
const testDraft = document.querySelector("#test-draft");
function formData() {
  const data = Object.fromEntries(
    [...new FormData(form)].map(([k, v]) => [
      k,
      k === "password" ? v : v.trim(),
    ]),
  );
  data.schemas = [...new Set(data.schemas.split(",").map((s) => s.trim()))];
  if (!data.configDir) delete data.configDir;
  return data;
}
async function submitProfile(testOnly) {
  saveButton.disabled = testDraft.disabled = true;
  try {
    const data = formData();
    if (testOnly) {
      delete data.profile;
      status(saved, "Oracle bağlantısı sınanıyor…");
      const result = await api("/api/profiles/test", data);
      status(saved, result.message);
      return;
    }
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
    saveButton.disabled = testDraft.disabled = false;
  }
}
form.onsubmit = (event) => {
  event.preventDefault();
  submitProfile(false);
};
testDraft.onclick = () => {
  const name = form.elements.profile;
  name.disabled = true;
  const valid = form.reportValidity();
  name.disabled = false;
  if (valid) submitProfile(true);
};
refresh().catch((e) => status(listStatus, e.message, true));
