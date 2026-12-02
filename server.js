import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerAnalysisPrompts } from "./prompts.js";
import { listProfiles, operations, obj, types } from "./oracle-catalog.js";

const server = new McpServer({ name: "oracle-analysis", version: "0.2.0" });
const result = (value) => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});
server.tool(
  "list_profiles",
  "Configured connections and allowed schemas",
  {},
  async () => result(listProfiles()),
);
for (const [id, op] of operations) {
  server.tool(id, op.description, op.fields, async (args) =>
    result(await op.run(args)),
  );
}
registerAnalysisPrompts(server, obj, types);
await server.connect(new StdioServerTransport());
