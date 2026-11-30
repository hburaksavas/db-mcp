import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const usage = 'npm run verify -- <profil> <şema> <nesne> "<tür>"';
const args = process.argv.slice(2);

async function verify() {
  if (args.includes("--help")) {
    console.log(usage);
    return;
  }
  if (args.length !== 0 && args.length !== 4) throw Error(usage);
  const client = new Client({ name: "oracle-metadata-verifier", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../server.js", import.meta.url))],
    env: process.env,
  });
  async function call(name, parameters) {
    const reply = await client.callTool({ name, arguments: parameters });
    if (reply.isError) throw Error(reply.content[0].text);
    return JSON.parse(reply.content[0].text);
  }
  try {
    await client.connect(transport);
    if (!args.length) {
      const profiles = await call("list_profiles", {});
      console.log("Tanımlı profiller:", JSON.stringify(profiles));
      console.log("Nesne erişimini sınamak için:", usage);
      return;
    }
    const [profile, owner, object, type] = args;
    const target = { profile, owner, object, type: type.toUpperCase() };
    const { checks } = await call("check_metadata_access", target);
    console.log(JSON.stringify({ ...target, checks }, null, 2));
    let failed = false;
    for (const [section, check] of Object.entries(checks)) {
      if (
        check.status === "query_failed" ||
        (section !== "dependencies" && check.status === "no_visible_rows")
      )
        failed = true;
    }
    // Exercise the same endpoints used by the IDE and report sizes only.
    if (checks.source.status === "visible") {
      const { rows } = await call("get_source", { ...target, lineCount: 1 });
      console.log("Okunan kaynak satırı:", rows.length);
      if (!rows.length) failed = true;
    }
    if (checks.ddl.status === "visible") {
      const { text } = await call("get_ddl", target);
      console.log("İlk DDL parçasının uzunluğu:", text?.length ?? 0);
      if (!text?.length) failed = true;
    }
    if (failed) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

verify().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
