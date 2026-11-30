import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { z } from "zod";
export const profileFile =
  process.env.ORACLE_MCP_CONFIG ||
  path.join(os.homedir(), ".oracle-mcp", "profiles.json");
export const profileSchema = z
  .object({
    user: z.string().min(1),
    passwordEnv: z.string().min(1),
    connectString: z.string().min(1),
    schemas: z.array(z.string().min(1)).min(1),
  })
  .strict();
export function readProfiles(file = profileFile) {
  return fs.existsSync(file)
    ? z
        .record(profileSchema)
        .parse(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")))
    : {};
}
