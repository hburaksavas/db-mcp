import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { profileFile, profileSchema, readProfiles } from "../profiles.js";

function save(alias, profile) {
  const file = path.resolve(profileFile);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const lock = file + ".lock";
  const temp = file + "." + randomUUID() + ".tmp";
  const fd = fs.openSync(lock, "wx", 0o600);
  try {
    const profiles = readProfiles(file);
    if (Object.hasOwn(profiles, alias))
      throw Error("Bu profil adı zaten kullanılıyor.");
    fs.writeFileSync(
      temp,
      JSON.stringify({ ...profiles, [alias]: profile }, null, 2) + "\n",
      { flag: "wx", mode: 0o600 },
    );
    fs.renameSync(temp, file);
  } finally {
    fs.closeSync(fd);
    fs.rmSync(lock, { force: true });
    fs.rmSync(temp, { force: true });
  }
}

async function setup() {
  const input = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  });
  const lines = input[Symbol.asyncIterator]();
  async function ask(label, fallback = "") {
    process.stdout.write(
      label + (fallback ? " [" + fallback + "]" : "") + ": ",
    );
    const answer = await lines.next();
    if (answer.done) throw Error("Giriş tamamlanmadı.");
    const value = answer.value.trim() || fallback;
    if (!value) throw Error(label + " gerekli.");
    return value;
  }
  try {
    const alias = await ask("Profil adı (ör. dev)");
    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(alias) ||
      ["__proto__", "prototype", "constructor"].includes(alias)
    )
      throw Error("Profil adı için harf, rakam, tire veya alt çizgi kullanın.");
    if (Object.hasOwn(readProfiles(), alias))
      throw Error("Bu profil adı zaten kullanılıyor.");
    const connectString = await ask(
      "Oracle bağlantı adresi (ör. db-host:1521/service)",
    );
    const user = await ask("Oracle kullanıcı adı");
    const schemas = [
      ...new Set(
        (await ask("Şemalar (virgülle ayırın, Oracle'daki yazımı kullanın)"))
          .split(",")
          .map((s) => s.trim()),
      ),
    ];
    if (schemas.some((s) => !s || s.length > 128))
      throw Error("Şema adları 1–128 karakter olmalı.");
    const passwordEnv = await ask(
      "Parolayı içeren ortam değişkeninin adı",
      "ORACLE_" + alias.replaceAll("-", "_").toUpperCase() + "_PASSWORD",
    );
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(passwordEnv))
      throw Error("Geçersiz ortam değişkeni adı.");
    save(
      alias,
      profileSchema.parse({ user, connectString, schemas, passwordEnv }),
    );
    console.log("\nProfil kaydedildi:", profileFile);
    console.log(
      "Parolanın " +
        passwordEnv +
        " değişkeninde tanımlı olduğundan emin olun. IDE ve MCP sürecini yeniden başlatın.",
    );
  } finally {
    input.close();
  }
}
setup().catch((error) => {
  console.error(
    error.code === "EEXIST"
      ? "Profil dosyası kilitli. Başka bir kurulum çalışıyor olabilir."
      : error.message,
  );
  process.exitCode = 1;
});
