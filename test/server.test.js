import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

test("stdio profile discovery and scope validation without Oracle", async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), "oracle-mcp-test-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const config = path.join(folder, "profiles.json");
  const profile = {
    user: "dummy",
    connectString: "unused",
    passwordEnv: "ORACLE_MCP_TEST_EMPTY",
    schemas: ["APP"],
  };
  await writeFile(
    config,
    JSON.stringify({ test: profile, dev: { ...profile, schemas: ["DEV"] } }),
  );
  const client = new Client({ name: "verification", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../server.js", import.meta.url))],
      env: { ORACLE_MCP_CONFIG: config, ORACLE_MCP_TEST_EMPTY: "" },
    }),
  );
  t.after(() => client.close());
  await t.test(
    "analysis prompts resolve with user-selected targets",
    async () => {
      const base = { profile: "test", owner: "APP", object: "ORDERS" };
      const cases = {
        diagnose_invalid: { ...base },
        read_package: { object: "PKG_SIPARIS" },
        analyze_package: { ...base, routine: "CANCEL_ORDER" },
        column_impact: { ...base, column: "STATUS" },
        compare_objects: {
          ...base,
          type: "TABLE",
          targetProfile: "dev",
          targetOwner: "DEV",
          targetObject: "OTHER_ORDERS",
        },
      };
      const catalog = await client.listPrompts();
      assert.deepEqual(
        catalog.prompts.map((p) => p.name).sort(),
        Object.keys(cases).sort(),
      );
      for (const [name, args] of Object.entries(cases)) {
        const prompt = await client.getPrompt({ name, arguments: args });
        const message = prompt.messages[0];
        assert.equal(message.role, "user");
        for (const value of Object.values(args))
          assert.ok(message.content.text.includes(JSON.stringify(value)));
      }
      await assert.rejects(
        client.getPrompt({ name: "column_impact", arguments: base }),
      );
    },
  );
  const tools = await client.listTools();
  assert.ok(tools.tools.some((tool) => tool.name === "check_metadata_access"));
  await t.test("scheduler discovery and scope enforcement", async () => {
    assert.ok(tools.tools.some((tool) => tool.name === "find_scheduler_jobs"));
    const response = await client.callTool({
      name: "find_scheduler_jobs",
      arguments: { profile: "test", owner: "DEV", term: "PKG_ORDER" },
    });
    assert.equal(response.isError, true);
    assert.match(response.content[0].text, /outside configured scope/);
  });
  const list = await client.callTool({ name: "list_profiles", arguments: {} });
  assert.deepEqual(JSON.parse(list.content[0].text), [
    { profile: "test", schemas: ["APP"] },
    { profile: "dev", schemas: ["DEV"] },
  ]);
  for (const [profile, owner, message] of [
    ["test", "DEV", /outside configured scope/],
    ["unknown", "APP", /outside configured scope/],
    ["test", "APP", /password environment variable missing/],
  ]) {
    const response = await client.callTool({
      name: "check_metadata_access",
      arguments: { profile, owner, object: "ORDERS", type: "TABLE" },
    });
    assert.equal(response.isError, true);
    assert.match(response.content[0].text, message);
  }
});

test("source and identifier lookups through the MCP transport", async (t) => {
  // Supply 4,325 catalog lines through the production MCP entry point.
  const mock = `
    import driver from ${JSON.stringify(import.meta.resolve("oracledb"))};
    driver.getConnection = async () => ({
      async execute(sql, binds) {
        if (sql.includes("sys.all_synonyms")) {
          if (binds.obj === "ALIAS") return {rows:[{KIND:"SYNONYM",TARGET_OWNER:"APP",TARGET_NAME:"PKG"}]};
          return {rows:[{KIND:"PACKAGE",TARGET_OWNER:binds.owner,TARGET_NAME:binds.obj}]};
        }
        if (sql.includes("sys.all_source") && !sql.includes("OFFSET") && binds.fetchCount) {
          const data = binds.kind === "PACKAGE" ? [1,2] : binds.obj === "SPEC_ONLY" ? [] : [1,2,3,4];
          return {rows:data.filter(n=>n>=binds.startLine).slice(0,binds.fetchCount).map(LINE=>({LINE,TEXT:"code"}))};
        }
        if (sql.includes("sys.all_identifiers")) {
          if (binds.owner !== "APP" || binds.obj !== null || binds.kind !== null || binds.usageKind !== "CALL" || binds.sig !== "A".repeat(32)) throw Error("Unexpected lookup scope");
          return {rows:[{OBJECT_NAME:"CALLER",OBJECT_TYPE:"PACKAGE BODY",LINE:27,SIGNATURE:binds.sig}]};
        }
        if (!sql.includes("line >= :startLine") || !sql.includes("FETCH NEXT :fetchCount")) throw Error("Unexpected SQL");
        const first = binds.startLine + binds.skip;
        const length = Math.max(0, Math.min(binds.fetchCount, 4326 - first));
        return { rows: Array.from({length}, (_, i) => ({LINE:first+i,TEXT:"sample"})) };
      },
      async close() {}
    });
  `;
  const client = new Client({ name: "source-test", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [
        "--import",
        "data:text/javascript," + encodeURIComponent(mock),
        fileURLToPath(new URL("../server.js", import.meta.url)),
      ],
      env: {
        ORACLE_MCP_CONFIG: fileURLToPath(
          new URL("../examples/profiles.json", import.meta.url),
        ),
        ORACLE_TEST_PASSWORD: "fixture",
      },
    }),
  );
  t.after(() => client.close());
  await t.test(
    "PL/Scope signature lookup searches across units in the selected schema",
    async () => {
      const args = {
        profile: "test",
        owner: "APP",
        signature: "a".repeat(32),
        usage: "CALL",
      };
      const invoke = (args) =>
        client.callTool({ name: "find_identifiers", arguments: args });
      const reply = await invoke(args);
      assert.ok(!reply.isError, reply.content[0].text);
      assert.deepEqual(JSON.parse(reply.content[0].text).rows, [
        {
          OBJECT_NAME: "CALLER",
          OBJECT_TYPE: "PACKAGE BODY",
          LINE: 27,
          SIGNATURE: "A".repeat(32),
        },
      ]);
      assert.equal(
        (await invoke({ ...args, signature: "invalid" })).isError,
        true,
      );
      assert.equal((await invoke({ ...args, owner: "OTHER" })).isError, true);
    },
  );
  await t.test(
    "package source crosses sections and reports missing body",
    async () => {
      async function read(args) {
        const reply = await client.callTool({
          name: "get_package_source",
          arguments: {
            profile: "test",
            owner: "APP",
            object: "PKG",
            lineCount: 3,
            ...args,
          },
        });
        assert.ok(!reply.isError, reply.content[0].text);
        return JSON.parse(reply.content[0].text);
      }
      const alias = await read({ owner: undefined, object: "ALIAS" });
      assert.equal(alias.resolution.candidates[0].object, "PKG");
      assert.equal(alias.sections[0].firstLine, 1);
      const first = await read({});
      assert.deepEqual(
        first.sections.map((s) => [s.type, s.firstLine, s.lastLine]),
        [
          ["PACKAGE", 1, 2],
          ["PACKAGE BODY", 1, 1],
        ],
      );
      assert.deepEqual(first.next, { type: "PACKAGE BODY", startLine: 2 });
      const rest = await read({ cursor: first.next });
      assert.deepEqual(
        rest.sections[0].lines.map((r) => r.LINE),
        [2, 3, 4],
      );
      assert.equal(rest.next, null);
      const only = await read({ object: "SPEC_ONLY" });
      assert.equal(only.sections[1].status, "no_visible_rows");
      assert.equal(
        (await read({ part: "body" })).sections[0].type,
        "PACKAGE BODY",
      );
      assert.equal((await read({ part: "spec" })).next, null);
    },
  );
  const read = (args) =>
    client.callTool({
      name: "get_source",
      arguments: {
        profile: "test",
        owner: "APP",
        object: "PKG",
        type: "PACKAGE BODY",
        ...args,
      },
    });
  for (const [args, first, count, next] of [
    [{ offset: 100 }, 101, 100, 200],
    [{ startLine: 4315, lineCount: 5 }, 4315, 5, 5],
    [{ startLine: 4315, lineCount: 5, offset: 5 }, 4320, 5, 10],
    [{ startLine: 4315, lineCount: 5, offset: 10 }, 4325, 1, null],
    [{ startLine: 4326 }, undefined, 0, null],
  ]) {
    const response = await read(args);
    assert.ok(!response.isError, response.content[0].text);
    const { rows, nextOffset } = JSON.parse(response.content[0].text);
    assert.equal(rows[0]?.LINE, first);
    assert.equal(rows.length, count);
    assert.equal(nextOffset, next);
  }
  for (const args of [{ startLine: 0 }, { lineCount: 0 }, { lineCount: 101 }]) {
    assert.equal((await read(args)).isError, true);
  }
});
