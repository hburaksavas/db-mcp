import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { z } from "zod";
export const profileFile =
  process.env.ORACLE_MCP_CONFIG ||
  path.join(os.homedir(), ".oracle-mcp", "profiles.json");
export const profileFields = z
  .object({
    user: z.string().min(1),
    connectString: z.string().min(1),
    configDir: z.string().trim().min(1).optional(),
    schemas: z.array(z.string().min(1)).min(1),
  })
  .strict();
export const profileSchema = z.union([
  profileFields.extend({ passwordEnv: z.string().min(1) }),
  profileFields.extend({ protectedPassword: z.string().min(1) }),
]);
export function readProfiles(file = profileFile) {
  return fs.existsSync(file)
    ? z
        .record(profileSchema)
        .parse(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")))
    : {};
}

export function saveProfile(alias, profile) {
  updateProfiles((profiles) => {
    if (Object.hasOwn(profiles, alias))
      throw Object.assign(Error("Bu profil adı zaten kullanılıyor."), {
        code: "EEXIST",
      });
    return { ...profiles, [alias]: profile };
  });
}

export function deleteProfile(alias) {
  return updateProfiles((profiles) => {
    if (!Object.hasOwn(profiles, alias)) return;
    delete profiles[alias];
    return profiles;
  });
}

function updateProfiles(update) {
  const file = path.resolve(profileFile);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const lock = file + ".lock";
  const temp = file + "." + randomUUID() + ".tmp";
  const fd = fs.openSync(lock, "wx", 0o600);
  try {
    const profiles = update(readProfiles(file));
    if (!profiles) return false;
    fs.writeFileSync(temp, JSON.stringify(profiles, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    fs.renameSync(temp, file);
    return true;
  } finally {
    fs.closeSync(fd);
    fs.rmSync(lock, { force: true });
    fs.rmSync(temp, { force: true });
  }
}
