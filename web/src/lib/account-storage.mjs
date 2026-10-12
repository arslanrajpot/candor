// Browser storage that holds one person's work (run history, assistant chat,
// shortlist…). With accounts on, two people can use the same browser, so this
// is cleared when someone signs out, and again whenever a different account is
// the one opening the app (a session that expired without a sign-out).
// Preferences that aren't anyone's data (theme, panel size) are kept.

export const PERSONAL_KEYS = [
  "career-ops:jobs",
  "career-ops:chat",
  "career-ops:explore-results",
  "career-ops:shortlist",
  "career-ops:hidden",
  "career-ops:first-score-seen",
  "career-ops:usage-budget",
];
export const ACCOUNT_KEY = "career-ops:account";

/** Remove every personal key from the given storages. Never throws. */
export function clearPersonalStorage(storages) {
  for (const storage of storages) {
    if (!storage) continue;
    for (const key of PERSONAL_KEYS) {
      try {
        storage.removeItem(key);
      } catch {
        /* blocked storage */
      }
    }
  }
}

/**
 * Make sure what's stored belongs to `accountId`: when the browser last held
 * another account's work, clear it first. Returns true when it cleared.
 */
export function reconcileAccountStorage(accountId, storages) {
  const [local] = storages;
  if (!accountId || !local) return false;
  let previous = null;
  try {
    previous = local.getItem(ACCOUNT_KEY);
  } catch {
    return false;
  }
  if (previous === accountId) return false;
  // No record yet: storage from before this check existed can't be attributed
  // to anyone, so it is cleared too rather than shown to whoever comes first.
  clearPersonalStorage(storages);
  try {
    local.setItem(ACCOUNT_KEY, accountId);
  } catch {
    /* blocked storage */
  }
  return true;
}
