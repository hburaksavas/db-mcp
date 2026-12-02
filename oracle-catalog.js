import { profilePassword } from "./windows-password.js";
import { routinePage } from "./routine-source.js";
import { resolvePackage } from "./package-resolution.js";
import { readProfiles } from "./profiles.js";
import { schedulerQuery } from "./scheduler.js";
import oracledb from "oracledb";
import { z } from "zod";

export const operations = new Map();
const name = z.string().min(1).max(128);
export const types = [
  "TABLE",
  "VIEW",
  "PACKAGE",
  "PACKAGE BODY",
  "PROCEDURE",
  "FUNCTION",
  "TRIGGER",
  "TYPE",
  "TYPE BODY",
  "SYNONYM",
];
const scope = {
  profile: name,
  owner: name.describe("Exact schema name as listed in the profile"),
};
export const obj = {
  ...scope,
  object: name.describe("Exact dictionary object name"),
};
const page = { offset: z.number().int().min(0).default(0) };
export function listProfiles() {
  return Object.entries(readProfiles()).map(([profile, p]) => ({
    profile,
    schemas: p.schemas,
  }));
}

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
async function withOracle(profile, run) {
  const password = profile.password ?? (await profilePassword(profile));
  if (!password)
    throw new RequestError(
      503,
      "Profile password environment variable missing",
    );
  let db;
  try {
    db = await oracledb.getConnection({
      user: profile.user,
      password,
      connectString: profile.connectString,
      configDir: profile.configDir ?? process.env.TNS_ADMIN,
    });
    db.callTimeout = 15000;
    return await run(
      async (sql, binds) =>
        (
          await db.execute(sql, binds, {
            outFormat: oracledb.OUT_FORMAT_OBJECT,
          })
        ).rows,
    );
  } catch (err) {
    if (err instanceof RequestError) throw err;
    throw new RequestError(
      502,
      "Oracle metadata request failed (" +
        (err.code || "connection or catalog error") +
        ")",
    );
  } finally {
    if (db) await db.close();
  }
}

export async function testProfile(profile) {
  await withOracle(profile, (query) =>
    query("SELECT 1 FROM sys.all_objects WHERE owner = :owner AND ROWNUM = 1", {
      owner: profile.schemas[0],
    }),
  );
}

function tool(id, description, fields, run) {
  operations.set(id, {
    description,
    fields,
    async run(args) {
      const profiles = readProfiles();
      const p = Object.hasOwn(profiles, args.profile) && profiles[args.profile];
      if (!p || (args.owner !== undefined && !p.schemas.includes(args.owner)))
        throw new RequestError(
          403,
          "Profile or schema outside configured scope",
        );
      return withOracle(p, async (query) => ({
        profile: args.profile,
        owner: args.owner,
        object: args.object,
        ...(await run(args, query, p)),
      }));
    },
  });
}
const sourceTypes = new Set([
  "PACKAGE",
  "PACKAGE BODY",
  "PROCEDURE",
  "FUNCTION",
  "TRIGGER",
  "TYPE",
  "TYPE BODY",
]);
async function probe(query, sql, binds) {
  try {
    const rows = await query(sql, binds);
    return { status: rows.length ? "visible" : "no_visible_rows" };
  } catch (error) {
    // Preserve independent results when Oracle denies access to one catalog.
    if (!error.errorNum) throw error;
    return { status: "query_failed", code: error.code };
  }
}
tool(
  "check_metadata_access",
  "Check catalog visibility for one named object. No visible rows may mean absent or hidden. Source visibility includes wrapped text.",
  { ...obj, type: z.enum(types) },
  async (a, query) => {
    const binds = { owner: a.owner, obj: a.object, kind: a.type };
    const object = await probe(
      query,
      "SELECT 1 FROM sys.all_objects WHERE owner=:owner AND object_name=:obj AND object_type=:kind AND rownum=1",
      binds,
    );
    const source = sourceTypes.has(a.type)
      ? await probe(
          query,
          "SELECT 1 FROM sys.all_source WHERE owner=:owner AND name=:obj AND type=:kind AND rownum=1",
          binds,
        )
      : { status: "not_applicable" };
    const dependencies = await probe(
      query,
      "SELECT 1 FROM sys.all_dependencies WHERE owner=:owner AND name=:obj AND type=:kind AND rownum=1",
      binds,
    );
    const ddl = await probe(
      query,
      "SELECT 1 FROM sys.dual WHERE sys.dbms_lob.getlength(sys.dbms_metadata.get_ddl(:kind,:obj,:owner)) > 0",
      {
        ...binds,
        kind: a.type.replace(" ", "_"),
      },
    );
    return { type: a.type, checks: { object, source, dependencies, ddl } };
  },
);
async function paged(query, sql, binds, offset, limit = 100) {
  const rows = await query(
    sql + " OFFSET :skip ROWS FETCH NEXT :fetchCount ROWS ONLY",
    { ...binds, skip: offset, fetchCount: limit + 1 },
  );
  return {
    rows: rows.slice(0, limit),
    nextOffset: rows.length > limit ? offset + limit : null,
  };
}
tool(
  "find_objects",
  "Find visible supported objects by partial name and optional Oracle validity status. Use INVALID to investigate compilation problems.",
  {
    ...scope,
    term: z.string().max(128).default(""),
    status: z.enum(["VALID", "INVALID"]).optional(),
    ...page,
  },
  (a, q) =>
    paged(
      q,
      `SELECT object_name,object_type,status FROM sys.all_objects WHERE owner=:owner AND object_type IN (${types.map((t) => "'" + t + "'").join(",")}) AND (:status IS NULL OR status=:status) AND (:term IS NULL OR instr(upper(object_name),upper(:term))>0) ORDER BY object_name,object_type`,
      { owner: a.owner, term: a.term, status: a.status ?? null },
      a.offset,
    ),
);
tool(
  "search_source",
  "Find literal text in source lines. Optionally restrict the containing object and type. MATCH_COLUMN and EXCERPT_START are 1-based; each matching line appears once.",
  {
    ...scope,
    term: z.string().min(1).max(256),
    object: name.optional(),
    type: z.enum([...sourceTypes]).optional(),
    ...page,
  },
  (a, q) =>
    paged(
      q,
      `WITH matches AS (
         SELECT name,type,line,text,instr(upper(text), upper(:term)) AS match_column
         FROM sys.all_source WHERE owner=:owner
           AND (:obj IS NULL OR name=:obj)
           AND (:kind IS NULL OR type=:kind)
       ), excerpts AS (
         SELECT matches.*, greatest(1,match_column-120) AS excerpt_start
         FROM matches WHERE match_column>0
       )
       SELECT name,type,line,match_column,excerpt_start,substr(text,excerpt_start,2000) AS excerpt
       FROM excerpts ORDER BY name,type,line`,
      {
        owner: a.owner,
        term: a.term,
        obj: a.object ?? null,
        kind: a.type ?? null,
      },
      a.offset,
    ),
);
tool(
  "get_routine_source",
  "Read a package member's declaration and implementation. Return at most 500 source lines combined. Report truncation and wait for the user to request more before using nextOffset. When select_signature is returned ask which signature to read. Differing declaration and body headers are separate choices.",
  {
    ...obj,
    owner: name.optional(),
    routine: name,
    signature: z.string().length(64).optional(),
    ...page,
    lineCount: z.number().int().min(1).max(500).default(500),
  },
  async (a, query, profile) => {
    const resolution = await resolvePackage(
      query,
      profile.schemas,
      a.object,
      a.owner,
    );
    if (resolution.status !== "resolved") return { resolution };
    const [target] = resolution.candidates;
    const rows = await query(
      "SELECT type,line,text FROM sys.all_source WHERE owner=:owner AND name=:obj AND type IN ('PACKAGE','PACKAGE BODY') ORDER BY type,line",
      { owner: target.owner, obj: target.object },
    );
    return { resolution, ...routinePage(rows, a) };
  },
);
tool(
  "get_package_source",
  "Read a whole named package: specification first, then body. Default part is both. Continue with the returned next cursor until null. Omit owner to search the profile schemas for an exact package name or synonym. If resolution is ambiguous, select a candidate before reading. Continue against the returned canonical owner and object.",
  {
    ...obj,
    owner: name.optional(),
    part: z.enum(["both", "spec", "body"]).default("both"),
    cursor: z
      .object({
        type: z.enum(["PACKAGE", "PACKAGE BODY"]),
        startLine: z.number().int().positive(),
      })
      .optional(),
    lineCount: z.number().int().min(1).max(100).default(100),
  },
  async (a, query, profile) => {
    const resolution = await resolvePackage(
      query,
      profile.schemas,
      a.object,
      a.owner,
    );
    if (resolution.status !== "resolved")
      return { resolution, sections: [], next: null };
    const [target] = resolution.candidates;
    const types =
      a.part === "both"
        ? ["PACKAGE", "PACKAGE BODY"]
        : [a.part === "spec" ? "PACKAGE" : "PACKAGE BODY"];
    const first = a.cursor ? types.indexOf(a.cursor.type) : 0;
    if (first < 0)
      throw new RequestError(400, "Cursor is outside requested package part");
    const sections = [];
    let remaining = a.lineCount;
    for (const type of types.slice(first)) {
      const startLine = a.cursor?.type === type ? a.cursor.startLine : 1;
      if (!remaining)
        return { resolution, sections, next: { type, startLine } };
      const rows = await query(
        "SELECT line,text FROM sys.all_source WHERE owner=:owner AND name=:obj AND type=:kind AND line >= :startLine ORDER BY line FETCH NEXT :fetchCount ROWS ONLY",
        {
          owner: target.owner,
          obj: target.object,
          kind: type,
          startLine,
          fetchCount: remaining + 1,
        },
      );
      const lines = rows.slice(0, remaining);
      sections.push({
        type,
        status: lines.length ? "visible" : "no_visible_rows",
        firstLine: lines[0]?.LINE ?? null,
        lastLine: lines.at(-1)?.LINE ?? null,
        lines,
      });
      if (rows.length > remaining)
        return {
          resolution,
          sections,
          next: { type, startLine: rows[remaining].LINE },
        };
      remaining -= lines.length;
    }
    return { resolution, sections, next: null };
  },
);
tool(
  "get_source",
  "Read numbered PL/SQL lines at or after startLine (1-based). For continuation keep startLine and lineCount unchanged and pass nextOffset as offset.",
  {
    ...obj,
    type: z.enum(types),
    startLine: z.number().int().positive().default(1),
    lineCount: z.number().int().min(1).max(100).default(100),
    ...page,
  },
  (a, q) =>
    paged(
      q,
      "SELECT line,text FROM sys.all_source WHERE owner=:owner AND name=:obj AND type=:kind AND line >= :startLine ORDER BY line",
      { owner: a.owner, obj: a.object, kind: a.type, startLine: a.startLine },
      a.offset,
      a.lineCount,
    ),
);
tool(
  "dependencies",
  "Direct object dependencies within configured schemas",
  {
    ...obj,
    type: z.enum(types),
    direction: z.enum(["uses", "used_by"]),
    ...page,
  },
  (a, q, p) => {
    const [src, dst] =
      a.direction === "uses" ? ["", "referenced_"] : ["referenced_", ""];
    const binds = { owner: a.owner, obj: a.object, kind: a.type };
    const allowed = p.schemas.map((s, i) => {
      binds["s" + i] = s;
      return ":s" + i;
    });
    return paged(
      q,
      `SELECT DISTINCT ${dst}owner AS owner,${dst}name AS name,${dst}type AS type FROM sys.all_dependencies WHERE ${src}owner=:owner AND ${src}name=:obj AND ${src}type=:kind AND referenced_link_name IS NULL AND ${dst}owner IN (${allowed.join(",")}) ORDER BY 1,2,3`,
      binds,
      a.offset,
    );
  },
);
tool(
  "find_comments",
  "Search table and column descriptions",
  { ...scope, term: z.string().min(1).max(256), ...page },
  (a, q) =>
    paged(
      q,
      `SELECT table_name,column_name,comments FROM (
    SELECT owner,table_name,column_name,comments FROM sys.all_col_comments
    UNION ALL SELECT owner,table_name,NULL,comments FROM sys.all_tab_comments
  ) WHERE owner=:owner AND instr(upper(comments),upper(:term))>0 ORDER BY table_name,column_name`,
      { owner: a.owner, term: a.term },
      a.offset,
    ),
);
tool(
  "foreign_keys",
  "Resolve incoming or outgoing foreign keys and corresponding columns in allowed schemas",
  { ...obj, direction: z.enum(["incoming", "outgoing"]), ...page },
  (a, q, p) => {
    const src = a.direction === "incoming" ? "parent" : "child";
    const dst = a.direction === "incoming" ? "child" : "parent";
    const binds = { owner: a.owner, obj: a.object };
    const allowed = p.schemas.map((s, i) => {
      binds["s" + i] = s;
      return ":s" + i;
    });
    return paged(
      q,
      `SELECT child.owner AS child_owner,child.table_name AS child_table,cc.column_name AS child_column,
      child.constraint_name,parent.owner AS parent_owner,parent.table_name AS parent_table,pc.column_name AS parent_column
      FROM sys.all_constraints child JOIN sys.all_constraints parent ON parent.owner=child.r_owner AND parent.constraint_name=child.r_constraint_name
      JOIN sys.all_cons_columns cc ON cc.owner=child.owner AND cc.constraint_name=child.constraint_name
      JOIN sys.all_cons_columns pc ON pc.owner=parent.owner AND pc.constraint_name=parent.constraint_name AND pc.position=cc.position
      WHERE child.constraint_type='R' AND ${src}.owner=:owner AND ${src}.table_name=:obj AND ${dst}.owner IN (${allowed.join(",")})
      ORDER BY child.owner,child.constraint_name,cc.position`,
      binds,
      a.offset,
    );
  },
);
tool(
  "find_scheduler_jobs",
  "List visible Scheduler job definitions in one schema. Optional literal text matches job and program names or actions. Named program actions are resolved within the profile's allowed schemas. Matches are candidates. Chains are not expanded.",
  { ...scope, term: z.string().max(256).default(""), ...page },
  (a, query, profile) => {
    const { sql, binds } = schedulerQuery(
      a.owner,
      a.term || null,
      profile.schemas,
    );
    return paged(query, sql, binds, a.offset);
  },
);
tool(
  "find_identifiers",
  "Search compiler-recorded PL/Scope identifiers in one schema. Use a declaration's signature and usage CALL to locate matching call sites. Object and type restrict the containing compilation unit. Empty results only reflect visible, collected metadata.",
  {
    ...scope,
    object: name.optional(),
    type: z.enum([...sourceTypes]).optional(),
    identifier: name
      .optional()
      .describe("Exact identifier name as stored by Oracle"),
    signature: z
      .string()
      .regex(/^[a-fA-F0-9]{32}$/)
      .optional(),
    usage: z
      .enum(["CALL", "DECLARATION", "DEFINITION", "REFERENCE", "ASSIGNMENT"])
      .optional(),
    ...page,
  },
  (a, query) =>
    paged(
      query,
      `SELECT object_name, object_type, name, type, signature,
      usage, line, col, usage_id, usage_context_id
    FROM sys.all_identifiers
    WHERE owner = :owner
      AND (:obj IS NULL OR object_name = :obj)
      AND (:kind IS NULL OR object_type = :kind)
      AND (:identifier IS NULL OR name = :identifier)
      AND (:sig IS NULL OR upper(signature) = :sig)
      AND (:usageKind IS NULL OR usage = :usageKind)
    ORDER BY object_name, object_type, line, col, usage_id`,
      {
        owner: a.owner,
        obj: a.object ?? null,
        kind: a.type ?? null,
        identifier: a.identifier ?? null,
        sig: a.signature?.toUpperCase() ?? null,
        usageKind: a.usage ?? null,
      },
      a.offset,
    ),
);
const sections = {
  plscope_settings:
    "SELECT type, plscope_settings FROM sys.all_plsql_object_settings WHERE owner=:owner AND name=:obj ORDER BY type",
  procedures:
    "SELECT object_name,procedure_name,overload,subprogram_id FROM sys.all_procedures WHERE owner=:owner AND object_name=:obj ORDER BY subprogram_id",
  columns:
    "SELECT column_id,column_name,data_type,data_length,data_precision,data_scale,nullable FROM sys.all_tab_columns WHERE owner=:owner AND table_name=:obj ORDER BY column_id",
  comments:
    "SELECT column_name,comments FROM sys.all_col_comments WHERE owner=:owner AND table_name=:obj ORDER BY column_name",
  table_comment:
    "SELECT comments FROM sys.all_tab_comments WHERE owner=:owner AND table_name=:obj ORDER BY table_name",
  constraints:
    "SELECT c.constraint_name,c.constraint_type,k.column_name,k.position,c.r_owner,c.r_constraint_name FROM sys.all_constraints c LEFT JOIN sys.all_cons_columns k ON k.owner=c.owner AND k.constraint_name=c.constraint_name WHERE c.owner=:owner AND c.table_name=:obj ORDER BY c.constraint_name,k.position",
  indexes:
    "SELECT index_owner,index_name,column_name,column_position FROM sys.all_ind_columns WHERE table_owner=:owner AND table_name=:obj ORDER BY index_owner,index_name,column_position",
  triggers:
    "SELECT owner,trigger_name,triggering_event,status FROM sys.all_triggers WHERE table_owner=:owner AND table_name=:obj ORDER BY owner,trigger_name",
  arguments:
    "SELECT package_name,object_name,overload,subprogram_id,argument_name,position,in_out,data_type,type_owner,type_name FROM sys.all_arguments WHERE owner=:owner AND (package_name=:obj OR (package_name IS NULL AND object_name=:obj)) ORDER BY object_name,subprogram_id,sequence",
  synonyms:
    "SELECT table_owner,table_name,db_link FROM sys.all_synonyms WHERE owner=:owner AND synonym_name=:obj ORDER BY synonym_name",
  errors: `SELECT e.type,e.line,e.position,e.text,e.attribute,e.message_number,s.text AS source_text
     FROM sys.all_errors e LEFT JOIN sys.all_source s
       ON s.owner=e.owner AND s.name=e.name AND s.type=e.type AND s.line=e.line
     WHERE e.owner=:owner AND e.name=:obj ORDER BY e.type,e.sequence`,
};
tool(
  "describe_object",
  "Read one catalog section for an object",
  { ...obj, section: z.enum(Object.keys(sections)), ...page },
  (a, q) =>
    paged(q, sections[a.section], { owner: a.owner, obj: a.object }, a.offset),
);
tool(
  "get_ddl",
  "Read object creation DDL in character chunks. Cross-schema access depends on Oracle privileges.",
  { ...obj, type: z.enum(types), offset: z.number().int().min(0).default(0) },
  async (a, q) => {
    const [row] = await q(
      "WITH d AS (SELECT sys.dbms_metadata.get_ddl(:kind,:obj,:owner) ddl FROM sys.dual) SELECT sys.dbms_lob.substr(ddl,1000,:pos) AS text,sys.dbms_lob.getlength(ddl) AS total_length FROM d",
      {
        kind: a.type.replace(" ", "_"),
        obj: a.object,
        owner: a.owner,
        pos: a.offset + 1,
      },
    );
    return {
      text: row.TEXT,
      totalLength: row.TOTAL_LENGTH,
      nextOffset: a.offset + 1000 < row.TOTAL_LENGTH ? a.offset + 1000 : null,
    };
  },
);
