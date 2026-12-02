import test from "node:test";
import assert from "node:assert/strict";
import { resolvePackage } from "../package-resolution.js";

const allowed = ["APP", "APP_CORE"];
const pkg = { KIND: "PACKAGE" };
const synonym = (owner, object, dbLink = null) => ({
  KIND: "SYNONYM",
  TARGET_OWNER: owner,
  TARGET_NAME: object,
  DB_LINK: dbLink,
});
function lookup(catalog) {
  return async (_sql, { owner, obj }) => {
    assert.ok(allowed.includes(owner));
    const row = catalog[owner + "." + obj];
    return row ? [row] : [];
  };
}
test("deduplicates direct and chained names by the resolved package", async () => {
  const query = lookup({
    "APP.PKG": synonym("APP_CORE", "ALIAS"),
    "APP_CORE.ALIAS": synonym("APP_CORE", "PKG"),
    "APP_CORE.PKG": pkg,
  });
  const r = await resolvePackage(query, allowed, "PKG");
  assert.equal(r.status, "resolved");
  assert.deepEqual(r.candidates, [
    {
      owner: "APP_CORE",
      object: "PKG",
      matchedNames: allowed.map((owner) => ({ owner, object: "PKG" })),
    },
  ]);
});
test("different final packages require a choice unless owner is specified", async () => {
  const query = lookup({
    "APP.PKG": synonym("APP_CORE", "REAL_PKG"),
    "APP_CORE.REAL_PKG": pkg,
    "APP_CORE.PKG": pkg,
  });
  assert.equal(
    (await resolvePackage(query, allowed, "PKG")).status,
    "choose_target",
  );
  assert.equal(
    (await resolvePackage(query, allowed, "PKG", "APP")).candidates[0]
      .object,
    "REAL_PKG",
  );
});
test("reports inaccessible, cyclic and remote synonym targets", async () => {
  for (const [row, reason] of [
    [synonym("OTHER", "X"), "outside_profile"],
    [synonym("APP_CORE", "MISSING"), "target_not_visible_as_package"],
    [synonym("APP", "PKG"), "synonym_cycle"],
    [synonym("APP_CORE", "X", "REMOTE"), "remote_target"],
  ]) {
    const r = await resolvePackage(
      lookup({ "APP.PKG": row }),
      allowed,
      "PKG",
    );
    assert.equal(r.status, "unresolved");
    assert.equal(r.unresolved[0].reason, reason);
  }
});
