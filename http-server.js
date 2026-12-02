import { agentGuide } from "./agent-guide.js";
import { servePage, profileAction } from "./profile-ui.js";
import http from "node:http";
import { z } from "zod";
import { listProfiles, operations, RequestError } from "./oracle-catalog.js";

function parseArgs(url, pathArgs) {
  const args = Object.assign(Object.create(null), pathArgs);
  for (let [key, value] of url.searchParams) {
    if (key === "limit") key = "lineCount";
    if (Object.hasOwn(args, key))
      throw new RequestError(400, "Repeated parameter: " + key);
    if (["offset", "lineCount", "startLine"].includes(key)) {
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
        throw new RequestError(400, "Invalid integer: " + key);
      value = Number(value);
    } else if (key === "cursor") {
      try {
        value = JSON.parse(value);
      } catch {
        throw new RequestError(400, "Invalid cursor JSON");
      }
    }
    args[key] = value;
  }
  return args;
}

async function dispatch(url) {
  if (url.pathname === "/api/guide") return agentGuide;
  const parts = url.pathname.split("/").slice(1);
  if (url.pathname === "/api/profiles" && !url.search) return listProfiles();
  let operation, args;
  if (parts.length === 3 && parts[0] === "api" && parts[1] === "metadata") {
    operation = parts[2];
    args = parseArgs(url, {});
  } else if (
    parts[0] === "api" &&
    parts[1] === "profiles" &&
    parts[3] === "packages" &&
    (parts.length === 5 || (parts.length === 7 && parts[5] === "routines"))
  ) {
    let names;
    try {
      names = parts.map(decodeURIComponent);
    } catch {
      throw new RequestError(400, "Invalid URL encoding");
    }
    const target = { profile: names[2], object: names[4] };
    operation = "get_package_source";
    if (parts.length === 7) {
      target.routine = names[6];
      operation = "get_routine_source";
    }
    args = parseArgs(url, target);
  }
  const op = operations.get(operation);
  if (!op) throw new RequestError(404, "Unknown endpoint");
  const parsed = z.object(op.fields).strict().safeParse(args);
  if (!parsed.success)
    throw new RequestError(
      400,
      parsed.error.issues
        .map((i) => [i.path.join("."), i.message].filter(Boolean).join(": "))
        .join(", "),
    );
  return op.run(parsed.data);
}

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw Error("PORT must be 0–65535");
const server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader(
    "Link",
    '</api/guide>; rel="service-desc"; type="application/json"',
  );
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    const authority = req.headers.host ?? "";
    if (
      !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(authority) ||
      (req.headers.origin && req.headers.origin !== "http://" + authority) ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      throw new RequestError(403, "Local requests only");
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    if (req.method === "GET" && servePage(path, res)) return;
    if (
      (req.method === "POST" &&
        ["/api/profiles", "/api/profiles/test"].includes(path)) ||
      (req.method === "DELETE" && path === "/api/profiles")
    ) {
      const data = await profileAction(req, path);
      res.statusCode =
        path === "/api/profiles" && req.method === "POST" ? 201 : 200;
      res.end(JSON.stringify(data));
      return;
    }
    if (req.method !== "GET") {
      res.setHeader(
        "Allow",
        path === "/api/profiles"
          ? "GET, POST, DELETE"
          : path === "/api/profiles/test"
            ? "POST"
            : "GET",
      );
      throw new RequestError(405, "Use GET");
    }
    const data = await dispatch(new URL(req.url, "http://127.0.0.1"));
    res.end(JSON.stringify(data));
  } catch (err) {
    res.statusCode = err instanceof RequestError ? err.status : 500;
    res.end(
      JSON.stringify({
        error:
          err instanceof RequestError ? err.message : "Internal server error",
      }),
    );
  }
});
server.on("error", (err) => {
  console.error("HTTP sunucusu başlatılamadı:", err.code ?? err.message);
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () =>
  console.log("Oracle REST API http://127.0.0.1:" + server.address().port),
);
