import test from "node:test";
import assert from "node:assert/strict";
import { routinePage } from "../routine-source.js";

function catalog(type, text) {
  return text.split("\n").map((TEXT, i) => ({ TYPE: type, LINE: i + 1, TEXT }));
}
const args = { routine: "RUN", offset: 0, lineCount: 500 };
test("500 lines shared across spec and body; explicit next page reaches named end", () => {
  const spec = catalog(
    "PACKAGE",
    "package p is\nprocedure run(x number default 1);\nend;",
  );
  const body = catalog(
    "PACKAGE BODY",
    [
      "package body p is",
      "procedure run(x number) is",
      "procedure nested is begin null; end;",
      "begin",
      "if x=1 then null; end if;",
      "case x when 2 then null; end case;",
      ...Array(500).fill("null; -- end run;"),
      "dbms_output.put_line(q'[end run;]');",
      "end run; procedure other is begin null; end;",
      "end;",
    ].join("\n"),
  );
  const rows = [...spec, ...body];
  const first = routinePage(rows, args);
  assert.equal(first.lines.length, 500);
  assert.equal(first.nextOffset, 500);
  assert.equal(first.lines[0].type, "PACKAGE");
  const next = routinePage(rows, {
    ...args,
    signature: first.signature,
    offset: first.nextOffset,
  });
  assert.equal(next.nextOffset, null);
  assert.equal(next.lines.at(-1).TEXT, "end run;");
  assert.equal(next.lines.length + 500, first.totalLines);
});
test("overloads require selection, local routines do not leak", () => {
  const rows = catalog(
    "PACKAGE BODY",
    "package body p is procedure run(x number) is begin null; end; procedure run(x varchar2) is procedure local_proc is begin null; end; begin null; end; end;",
  );
  const choices = routinePage(rows, args);
  assert.equal(choices.options.length, 2);
  assert.equal(
    routinePage(rows, { ...args, signature: choices.options[1].id }).lines
      .length,
    1,
  );
  assert.equal(
    routinePage(rows, { ...args, routine: "LOCAL_PROC" }).status,
    "no_confirmed_match",
  );
});
test("wrapped or unconfirmed boundaries are reported", () => {
  assert.equal(
    routinePage(catalog("PACKAGE BODY", "package body p wrapped\nabc"), args)
      .sections["PACKAGE BODY"],
    "wrapped",
  );
  assert.equal(
    routinePage(
      catalog("PACKAGE BODY", "package body p is procedure run is begin null;"),
      args,
    ).sections["PACKAGE BODY"],
    "boundary_unknown",
  );
});
