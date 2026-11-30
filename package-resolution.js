const lookupSql = `SELECT DISTINCT 'PACKAGE' AS kind, owner AS target_owner,
    object_name AS target_name, NULL AS db_link
  FROM sys.all_objects WHERE owner=:owner AND object_name=:obj
    AND object_type IN ('PACKAGE','PACKAGE BODY')
  UNION ALL
  SELECT 'SYNONYM',table_owner,table_name,db_link FROM sys.all_synonyms
  WHERE owner=:owner AND synonym_name=:obj`;

export async function resolvePackage(query, schemas, object, owner) {
  const cache = new Map();
  const targets = new Map();
  const unresolved = [];
  for (const start of new Set(owner ? [owner] : schemas)) {
    let current = { owner: start, object };
    const via = [];
    const visited = new Set();
    for (;;) {
      const key = JSON.stringify([current.owner, current.object]);
      const stop = (reason, extra = {}) =>
        unresolved.push({ ...current, via, reason, ...extra });
      if (!schemas.includes(current.owner)) {
        stop("outside_profile");
        break;
      }
      if (visited.has(key)) {
        stop("synonym_cycle");
        break;
      }
      visited.add(key);
      if (!cache.has(key))
        cache.set(
          key,
          await query(lookupSql, { owner: current.owner, obj: current.object }),
        );
      const [row] = cache.get(key);
      if (!row) {
        if (via.length) stop("target_not_visible_as_package");
        break;
      }
      if (row.KIND === "PACKAGE") {
        if (!targets.has(key))
          targets.set(key, { ...current, matchedNames: [] });
        targets.get(key).matchedNames.push({ owner: start, object });
        break;
      }
      via.push(current);
      current = { owner: row.TARGET_OWNER, object: row.TARGET_NAME };
      if (row.DB_LINK) {
        stop("remote_target", { dbLink: row.DB_LINK });
        break;
      }
    }
  }
  const candidates = [...targets.values()];
  let status = "not_found";
  if (candidates.length === 1 && !unresolved.length) status = "resolved";
  else if (candidates.length) status = "choose_target";
  else if (unresolved.length) status = "unresolved";
  return { status, candidates, unresolved };
}
