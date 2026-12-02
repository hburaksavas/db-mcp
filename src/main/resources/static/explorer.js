const form = document.querySelector("#metadata-form");
const profiles = document.querySelector("#query-profile");
const owners = document.querySelector("#query-owner");
const operations = document.querySelector("#query-operation");
const fields = document.querySelector("#query-fields");
const output = document.querySelector("#query-result");
const message = document.querySelector("#query-status");
const run = document.querySelector("#query-run");
const next = document.querySelector("#query-next");
let definitions = [], saved = [], lastQuery, lastResult;
function option(value, label = value) {
  const el = document.createElement("option"); el.value = value; el.textContent = label; return el;
}
function resetPaging() { next.disabled = true; lastQuery = lastResult = undefined; }
function updateOwners() {
  owners.replaceChildren(...(saved.find(p => p.profile === profiles.value)?.schemas ?? []).map(s => option(s)));
  resetPaging();
}
function updateProfiles(items) {
  const selected = profiles.value; saved = items;
  profiles.replaceChildren(...items.map(p => option(p.profile)));
  if (items.some(p => p.profile === selected)) profiles.value = selected;
  updateOwners();
}
document.addEventListener("profiles-updated", e => updateProfiles(e.detail));
profiles.onchange = updateOwners;
owners.onchange = resetPaging;
function updateFields() {
  resetPaging(); fields.replaceChildren();
  const op = definitions.find(o => o.name === operations.value);
  document.querySelector("#operation-help").textContent = op?.description ?? "";
  if (!op) return;
  for (const [name, schema] of Object.entries(op.parameters.properties)) {
    if (["profile", "owner"].includes(name)) continue;
    const label = document.createElement("label"); label.textContent = name;
    let input;
    if (schema.enum) {
      input = document.createElement("select");
      if (!op.parameters.required.includes(name)) input.append(option("", "Seçiniz (isteğe bağlı)"));
      input.append(...schema.enum.map(v => option(v)));
    } else {
      input = document.createElement("input");
      input.type = schema.type === "integer" ? "number" : "text";
      if (schema.type === "integer") { input.min = schema.minimum; input.max = schema.maximum; input.step = "1"; }
      else if (schema.maxLength) input.maxLength = schema.maxLength;
    }
    input.name = name; input.required = op.parameters.required.includes(name);
    if (schema.default !== undefined) input.value = schema.default;
    input.oninput = resetPaging;
    label.append(input); fields.append(label);
  }
}
operations.onchange = updateFields;
async function query(params) {
  run.disabled = next.disabled = true; message.textContent = "Metadata okunuyor…"; message.classList.remove("error");
  try {
    const response = await fetch(`/api/metadata/${encodeURIComponent(operations.value)}?${params}`);
    const body = await response.json();
    if (!response.ok) throw Error(body.error || "İstek başarısız.");
    lastQuery = new URLSearchParams(params); lastResult = body;
    output.textContent = JSON.stringify(body, null, 2); message.textContent = "Metadata okundu.";
    next.disabled = body.nextOffset == null && body.next == null;
  } catch (e) { message.textContent = e.message; message.classList.add("error"); }
  finally { run.disabled = false; }
}
form.onsubmit = event => {
  event.preventDefault();
  const params = new URLSearchParams({ profile: profiles.value, owner: owners.value });
  for (const [key, value] of new FormData(form)) if (value !== "") params.set(key, value);
  query(params);
};
next.onclick = () => {
  if (!lastQuery || !lastResult) return;
  const params = new URLSearchParams(lastQuery);
  if (lastResult.next != null) params.set("cursor", JSON.stringify(lastResult.next));
  else params.set("offset", lastResult.nextOffset);
  if (lastResult.signature) params.set("signature", lastResult.signature);
  if (lastResult.resolution?.status === "resolved") {
    const target = lastResult.resolution.candidates[0]; params.set("owner", target.owner); params.set("object", target.object);
  }
  query(params);
};
Promise.all([fetch("/api/guide").then(r => { if (!r.ok) throw Error("Rehber okunamadı."); return r.json(); }),
  fetch("/api/profiles").then(r => { if (!r.ok) throw Error("Profiller okunamadı."); return r.json(); })])
  .then(([guide, items]) => {
    definitions = guide.operations; operations.replaceChildren(...definitions.map(o => option(o.name)));
    updateProfiles(items); updateFields();
  }).catch(e => { message.textContent = e.message; message.classList.add("error"); });
