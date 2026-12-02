import { protectPassword } from "./windows-password.js";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { operations, RequestError } from "./oracle-catalog.js";
import { profileFields, saveProfile, readProfiles } from "./profiles.js";

const alias = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,128}$/)
  .refine((s) => !["__proto__", "constructor", "prototype"].includes(s));
const fields = profileFields
  .extend({
    profile: alias,
    schemas: z.array(z.string().trim().min(1).max(128)).min(1),
  })
  .strict();

const input = z.union([
  fields.extend({ password: z.string().min(1).max(4096) }),
  fields.extend({ passwordEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/) }),
]);
const files = new Map([
  ["/", ["index.html", "text/html"]],
  ["/ui.js", ["ui.js", "text/javascript"]],
  ["/ui.css", ["ui.css", "text/css"]],
]);

export function servePage(path, res) {
  if (!files.has(path)) return false;
  const [file, type] = files.get(path);
  res.setHeader("Content-Type", type + "; charset=utf-8");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  res.end(readFileSync(new URL("./web/" + file, import.meta.url)));
  return true;
}

export async function profileAction(req, path) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    throw new RequestError(415, "JSON içerik gerekli.");
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) throw new RequestError(413, "Form çok büyük.");
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new RequestError(400, "Form okunamadı.");
  }
  if (path === "/api/profiles/test") {
    const check = z.object({ profile: alias }).strict().safeParse(body);
    if (!check.success)
      throw new RequestError(400, "Geçerli bir profil seçin.");
    const all = readProfiles();
    if (!Object.hasOwn(all, body.profile))
      throw new RequestError(404, "Profil bulunamadı.");
    await operations.get("find_objects").run({
      profile: body.profile,
      owner: all[body.profile].schemas[0],
      term: "",
      offset: 0,
    });
    return { message: "Oracle bağlantısı ve katalog sorgusu başarılı." };
  }
  const parsed = input.safeParse(body);
  if (!parsed.success)
    throw new RequestError(
      400,
      "Geçersiz alan: " + parsed.error.issues[0].path.join("."),
    );
  const { profile, password, ...config } = parsed.data;
  if (password !== undefined) {
    if (process.platform !== "win32")
      throw new RequestError(
        400,
        "Bu sistemde ortam değişkeni seçeneğini kullanın.",
      );
    config.protectedPassword = await protectPassword(password);
  }
  try {
    saveProfile(profile, config);
  } catch (e) {
    if (e.code === "EEXIST")
      throw new RequestError(
        409,
        "Profil adı kullanımda veya dosya başka bir işlem tarafından kaydediliyor.",
      );
    throw e;
  }
  return { profile, schemas: config.schemas };
}
