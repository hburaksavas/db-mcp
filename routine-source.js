import { createHash } from "node:crypto";

// Keep character offsets for clipping declarations that share a physical line.
function tokens(text) {
  const pattern =
    /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|(?:n?q)'([^\s'])|N?'(?:''|[^'])*'|"(?:""|[^"])*"|[\p{L}_$#][\p{L}\p{N}_$#]*|[^\s]/giu;
  const out = [];
  for (let match; (match = pattern.exec(text));) {
    const raw = match[0];
    if (/^(?:\s|--|\/\*)/.test(raw)) continue;
    if (match[1]) {
      const close =
        ({ "[": "]", "{": "}", "(": ")", "<": ">" }[match[1]] ?? match[1]) +
        "'";
      const end = text.indexOf(close, pattern.lastIndex);
      if (end < 0) throw Error("boundary_unknown");
      pattern.lastIndex = end + close.length;
    }
    out.push({
      key: raw.toUpperCase(),
      start: match.index,
      end: pattern.lastIndex,
    });
  }
  return out;
}

function scan(rows, requested) {
  if (!rows.length) return { status: "no_visible_rows", members: [] };
  const lines = rows.map((r) => r.TEXT?.replace(/[\r\n]+$/, "") ?? "");
  const text = lines.join("\n");
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const members = [];
  try {
    const ts = tokens(text);
    const key = (i) => ts[i]?.key;
    if (ts.slice(0, 10).some((t) => t.key === "WRAPPED"))
      return { status: "wrapped", members };
    if (ts.some((t) => t.key === "$IF")) throw Error("boundary_unknown");
    const routine = (i) => ["PROCEDURE", "FUNCTION"].includes(key(i));
    function parse(i, top) {
      const begin = i;
      const rawName = text.slice(ts[i + 1].start, ts[i + 1].end);
      const name = rawName.startsWith('"')
        ? rawName.slice(1, -1).replaceAll('""', '"')
        : rawName.toUpperCase();
      let depth = 0;
      i += 2;
      for (; i < ts.length; i++) {
        const k = key(i);
        if (!depth && [";", "AS", "IS"].includes(k)) break;
        if (k === "(") depth++;
        if (k === ")") depth--;
      }
      const headerEnd = i;
      const definition = key(i) !== ";";
      if (definition) {
        for (i++; i < ts.length && key(i) !== "BEGIN"; i++) {
          if (routine(i)) i = parse(i, false);
          else if (["END", "EXTERNAL", "LANGUAGE"].includes(key(i)))
            throw Error("boundary_unknown");
        }
        let blocks = 1;
        for (i++; i < ts.length; i++) {
          const k = key(i);
          if (routine(i)) {
            i = parse(i, false);
            continue;
          }
          if (k === "BEGIN" || k === "CASE") blocks++;
          if (k !== "END") continue;
          if (["IF", "LOOP"].includes(key(i + 1))) {
            i++;
            continue;
          }
          if (key(i + 1) === "CASE") i++;
          if (--blocks) continue;
          i++;
          if (key(i) !== ";" && key(i) === key(begin + 1)) i++;
          break;
        }
      }
      if (key(i) !== ";") throw Error("boundary_unknown");
      if (top && name === requested) {
        const first = ts[begin].start,
          last = ts[i].end;
        const firstIndex = starts.findLastIndex((n) => n <= first);
        const source = text
          .slice(first, last)
          .split("\n")
          .map((TEXT, j) => ({ LINE: rows[firstIndex + j].LINE, TEXT }));
        // Defaults can differ between a public declaration and its implementation.
        const headerTokens = ts.slice(begin, headerEnd);
        const signatureTokens = [];
        let nesting = 0,
          skipDefault = false;
        for (let j = 0; j < headerTokens.length; j++) {
          const t = headerTokens[j];
          if (nesting === 1 && (t.key === "," || t.key === ")"))
            skipDefault = false;
          if (
            nesting === 1 &&
            (t.key === "DEFAULT" ||
              (t.key === ":" && headerTokens[j + 1]?.key === "="))
          )
            skipDefault = true;
          if (!skipDefault)
            signatureTokens.push(
              t.key.startsWith('"') ? text.slice(t.start, t.end) : t.key,
            );
          if (t.key === "(") nesting++;
          if (t.key === ")") nesting--;
        }
        const identity = JSON.stringify(signatureTokens);
        members.push({
          identity,
          definition,
          header: text
            .slice(first, ts[headerEnd - 1].end)
            .replace(/\s+/g, " ")
            .slice(0, 512),
          source,
        });
      }
      return i;
    }
    for (let i = 0; i < ts.length; i++) {
      if (routine(i)) i = parse(i, true);
      else if (key(i) === "BEGIN") break; // package initialization
    }
    return { status: "visible", members };
  } catch {
    return { status: "boundary_unknown", members: [] };
  }
}

export function routinePage(rows, args) {
  const sections = {};
  const choices = new Map();
  for (const type of ["PACKAGE", "PACKAGE BODY"]) {
    const part = scan(
      rows.filter((r) => r.TYPE === type),
      args.routine,
    );
    sections[type] = part.status;
    for (const member of part.members) {
      const id = createHash("sha256").update(member.identity).digest("hex");
      if (!choices.has(id))
        choices.set(id, { header: member.header, parts: [] });
      choices.get(id).parts.push({ type, source: member.source });
    }
  }
  const options = [...choices].map(([id, c]) => ({
    id,
    header: c.header,
    parts: c.parts.map((p) => p.type),
  }));
  if (!options.length) return { status: "no_confirmed_match", sections };
  const id =
    args.signature ?? (options.length === 1 ? options[0].id : undefined);
  const selected = choices.get(id);
  if (!selected)
    return {
      status: "select_signature",
      options: options.slice(0, 100),
      optionCount: options.length,
      sections,
    };
  const all = selected.parts.flatMap((p) =>
    p.source.map((r) => ({ type: p.type, ...r })),
  );
  const lines = all.slice(args.offset, args.offset + args.lineCount);
  const end = args.offset + lines.length;
  return {
    status: "found",
    signature: id,
    sections,
    totalLines: all.length,
    lines,
    nextOffset: end < all.length ? end : null,
  };
}
