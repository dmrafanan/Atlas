import test from "node:test";
import assert from "node:assert/strict";
import { staffLinks } from "../app/staff/navigation.ts";

for (const role of ["admin", "agent"]) {
  for (const demo of [false, true]) {
    test(`workspace links for ${demo ? "demo" : "regular"} ${role}`, () => {
      const links = staffLinks({ role, user_id: demo ? "demo:sample" : "sample" });
      const paths = new Set(links.map(link => link.href));
      assert.equal(paths.size, links.length);
      for (const path of ["/inbox", "/support", "/knowledge"]) assert.ok(paths.has(path));
      for (const path of ["/staff/analytics", "/staff/team"]) assert.equal(paths.has(path), role === "admin");
      assert.equal(paths.has("/employee"), demo);
      assert.equal(paths.has("/staff/hr"), demo && role === "admin");
      assert.ok(!paths.has("/support/lab"));
    });
  }
}
