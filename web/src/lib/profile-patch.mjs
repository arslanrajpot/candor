/** Validate untrusted JSON before the profile route reads or writes user files.
 * @param {unknown} value
 * @returns {string | null} An actionable error, or null for a valid partial patch.
 */
export function profilePatchError(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "profile update must be an object";
  }
  for (const field of ["name", "email", "location", "currency", "remote"]) {
    if (field in value && typeof value[field] !== "string") {
      return `${field} must be a string`;
    }
  }
  if ("roles" in value && (!Array.isArray(value.roles) || value.roles.some((role) => typeof role !== "string"))) {
    return "roles must be an array of strings";
  }
  // The action can send a lone bound. The writer ignores it while saving
  // other fields, so do not require a pair here.
  for (const field of ["compMin", "compMax"]) {
    if (field in value && (typeof value[field] !== "number" || !Number.isFinite(value[field]) || value[field] <= 0)) {
      return `${field} must be a positive finite number`;
    }
  }
  if (typeof value.compMin === "number" && typeof value.compMax === "number" && value.compMin > value.compMax) {
    return "compMin must not exceed compMax";
  }
  if ("compFloor" in value && (typeof value.compFloor !== "number" || !Number.isFinite(value.compFloor) || value.compFloor <= 0)) {
    return "compFloor must be a positive finite number";
  }
  if ("needsSponsorship" in value && typeof value.needsSponsorship !== "boolean") {
    return "needsSponsorship must be true or false";
  }
  // Lists the profile form sends whole (an empty list clears it).
  for (const [field, max, maxLength] of [["authorizedIn", 10, 60], ["dealbreakers", 15, 200]]) {
    if (!(field in value)) continue;
    const list = value[field];
    if (!Array.isArray(list) || list.some((item) => typeof item !== "string")) return `${field} must be an array of strings`;
    if (list.length > max) return `${field} can hold at most ${max} entries`;
    if (list.some((item) => item.length > maxLength)) return `each ${field} entry must be at most ${maxLength} characters`;
  }
  for (const field of ["name", "email", "location", "currency", "remote"]) {
    if (typeof value[field] === "string" && value[field].length > 200) return `${field} must be at most 200 characters`;
  }
  if (Array.isArray(value.roles) && value.roles.some((role) => role.length > 120)) return "each role must be at most 120 characters";
  return null;
}

/** Trimmed, non-empty, de-duplicated entries of a string list. */
export function cleanList(list) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const v = String(item).trim();
    if (v && !seen.has(v.toLowerCase())) {
      seen.add(v.toLowerCase());
      out.push(v);
    }
  }
  return out;
}

const NUMBER = /(\d+(?:[.,]\d+)?)\s*([kK])?/g;
const amount = (m) => Math.round(Number(m[1].replace(",", ".")) * (m[2] ? 1000 : 1));

/**
 * The form's view of config/profile.yml. The salary range is free text in the
 * file ("$150K-200K", "150000-200000"); its two numbers are read when present.
 * @param {Record<string, any> | null} profile
 */
export function profileFormValues(profile) {
  const p = profile && typeof profile === "object" ? profile : {};
  const candidate = p.candidate ?? {};
  const comp = p.compensation ?? {};
  const location = p.location ?? {};
  const range = typeof comp.target_range === "string" ? [...comp.target_range.matchAll(NUMBER)].map(amount) : [];
  const floor = typeof comp.minimum === "number" ? comp.minimum : typeof comp.minimum === "string" ? amount([...comp.minimum.matchAll(NUMBER)][0] ?? [null, "0"]) : null;
  const str = (v) => (typeof v === "string" ? v : "");
  return {
    name: str(candidate.full_name),
    email: str(candidate.email),
    location: str(candidate.location),
    roles: cleanList(p.target_roles?.primary),
    compMin: range.length >= 2 ? range[0] : null,
    compMax: range.length >= 2 ? range[1] : null,
    compRangeText: str(comp.target_range),
    currency: str(comp.currency),
    remote: str(comp.location_flexibility),
    compFloor: floor || null,
    authorizedIn: cleanList(location.authorized_in),
    needsSponsorship: location.needs_sponsorship === true,
    dealbreakers: cleanList(p.dealbreakers),
  };
}
