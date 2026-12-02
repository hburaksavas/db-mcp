import { execFile } from "node:child_process";
import path from "node:path";

function dpapi(action, input) {
  if (process.platform !== "win32")
    throw Error("Parola saklama Windows gerektirir.");
  const program = path.join(
    process.env.SystemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())",
    `$result=[Security.Cryptography.ProtectedData]::${action}($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    "[Console]::Write([Convert]::ToBase64String($result))",
  ].join(";");
  return new Promise((resolve, reject) => {
    const child = execFile(
      program,
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 15000 },
      (err, out) => {
        if (err || !out)
          reject(Error("Windows parola koruması kullanılamadı."));
        else resolve(out);
      },
    );
    child.stdin.on("error", () => {}); // execFile reports helper startup and exit errors.
    child.stdin.end(input);
  });
}

export function protectPassword(password) {
  return dpapi("Protect", Buffer.from(password, "utf8").toString("base64"));
}
export async function profilePassword(profile) {
  if (profile.passwordEnv) return process.env[profile.passwordEnv];
  const value = await dpapi("Unprotect", profile.protectedPassword);
  return Buffer.from(value, "base64").toString("utf8");
}
