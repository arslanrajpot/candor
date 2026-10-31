// Run: node --test tests/lib/profile-form-values.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanList, profileFormValues, profilePatchError } from "../../src/lib/profile-patch.mjs";

test("the form reads the profile the evaluation uses", () => {
  const v = profileFormValues({
    candidate: { full_name: "Arslan", location: "Lahore" },
    target_roles: { primary: ["AI Engineer", "Full-Stack Engineer"] },
    compensation: { target_range: "$60K-90K", currency: "USD", location_flexibility: "Remote", minimum: 50000 },
    location: { authorized_in: ["Pakistan"], needs_sponsorship: true },
    dealbreakers: ["No on-site roles"],
  });
  assert.equal(v.name, "Arslan");
  assert.deepEqual([v.compMin, v.compMax, v.compFloor], [60000, 90000, 50000]);
  assert.deepEqual(v.authorizedIn, ["Pakistan"]);
  assert.equal(v.needsSponsorship, true);
  assert.deepEqual(v.dealbreakers, ["No on-site roles"]);
});

test("an empty or unusual profile still opens the form", () => {
  const v = profileFormValues(null);
  assert.deepEqual([v.name, v.roles, v.compMin, v.dealbreakers], ["", [], null, []]);
  const odd = profileFormValues({ compensation: { target_range: "competitive" } });
  assert.equal(odd.compMin, null);
  assert.equal(odd.compRangeText, "competitive", "kept so the form can show what's saved");
});

test("the new fields are validated", () => {
  assert.equal(profilePatchError({ dealbreakers: ["a", "b"], authorizedIn: [], needsSponsorship: false, compFloor: 40000 }), null);
  assert.match(profilePatchError({ dealbreakers: "no on-site" }), /array of strings/);
  assert.match(profilePatchError({ needsSponsorship: "yes" }), /true or false/);
  assert.match(profilePatchError({ compFloor: -1 }), /positive/);
  assert.match(profilePatchError({ dealbreakers: Array(16).fill("x") }), /at most 15/);
  assert.match(profilePatchError({ name: "x".repeat(201) }), /at most 200/);
});

test("lists are trimmed and de-duplicated", () => {
  assert.deepEqual(cleanList([" Pakistan ", "pakistan", "", "UAE"]), ["Pakistan", "UAE"]);
});
