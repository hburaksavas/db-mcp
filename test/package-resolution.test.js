import test from "node:test";
import assert from "node:assert/strict";
import { resolvePackage } from "../package-resolution.js";

const allowed = ["BANKINGLIVE", "CLS"];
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
    "BANKINGLIVE.PKG": synonym("CLS", "ALIAS"),
    "CLS.ALIAS": synonym("CLS", "PKG"),
    "CLS.PKG": pkg,
  });
  const r = await resolvePackage(query, allowed, "PKG");
  assert.equal(r.status, "resolved");
  assert.deepEqual(r.candidates, [
    {
      owner: "CLS",
      object: "PKG",
      matchedNames: allowed.map((owner) => ({ owner, object: "PKG" })),
    },
  ]);
});
test("different final packages require a choice unless owner is specified", async () => {
  const query = lookup({
    "BANKINGLIVE.PKG": synonym("CLS", "REAL_PKG"),
    "CLS.REAL_PKG": pkg,
    "CLS.PKG": pkg,
  });
  assert.equal(
    (await resolvePackage(query, allowed, "PKG")).status,
    "choose_target",
  );
  assert.equal(
    (await resolvePackage(query, allowed, "PKG", "BANKINGLIVE")).candidates[0]
      .object,
    "REAL_PKG",
  );
});
test("reports inaccessible, cyclic and remote synonym targets", async () => {
  for (const [row, reason] of [
    [synonym("OTHER", "X"), "outside_profile"],
    [synonym("CLS", "MISSING"), "target_not_visible_as_package"],
    [synonym("BANKINGLIVE", "PKG"), "synonym_cycle"],
    [synonym("CLS", "X", "REMOTE"), "remote_target"],
  ]) {
    const r = await resolvePackage(
      lookup({ "BANKINGLIVE.PKG": row }),
      allowed,
      "PKG",
    );
    assert.equal(r.status, "unresolved");
    assert.equal(r.unresolved[0].reason, reason);
  }
});
