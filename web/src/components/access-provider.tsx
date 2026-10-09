"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { aiSetupHref, aiSetupLabel, canVisit, effectiveCliId } from "@/lib/access.mjs";
import { reconcileAccountStorage } from "@/lib/account-storage.mjs";

// Who is looking at the app, for the parts of the UI that link somewhere: with
// accounts on, a regular user must never be sent to an admin-only page (the
// proxy would silently bounce them home), and the places to set up AI differ
// from a local install. One context, filled by the app shell from the server's
// own session check, so a link and the proxy can't disagree.

export type Access = {
  /** Multi-user (accounts) mode is on. */
  multiUser: boolean;
  /** Admin in multi-user mode; always true for a single-owner install. */
  isAdmin: boolean;
  /** The signed-in account's id ("" when accounts are off or nobody is signed in). */
  accountId: string;
};

const LOCAL: Access = { multiUser: false, isAdmin: true, accountId: "" };
const AccessContext = createContext<Access>(LOCAL);

export function AccessProvider({ value, children }: { value: Access; children: React.ReactNode }) {
  const { multiUser, isAdmin, accountId } = value;
  // Before any child restores its saved state (children's effects run before a
  // parent's, so this can't be an effect): clear another account's leftovers.
  useState(() => {
    if (multiUser && typeof window !== "undefined") {
      reconcileAccountStorage(accountId, [safeStorage("localStorage"), safeStorage("sessionStorage")]);
    }
    return null;
  });
  const memo = useMemo(() => ({ multiUser, isAdmin, accountId }), [multiUser, isAdmin, accountId]);
  return <AccessContext.Provider value={memo}>{children}</AccessContext.Provider>;
}

function safeStorage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

// The pure helpers live in lib/access.mjs so tests and non-React code share them.
export { aiSetupHref, aiSetupLabel, canVisit, effectiveCliId };

export function useAccess() {
  const access = useContext(AccessContext);
  return useMemo(
    () => ({
      ...access,
      canVisit: (href: string) => canVisit(access, href),
      aiSetupHref: aiSetupHref(access),
      aiSetupLabel: aiSetupLabel(access),
    }),
    [access],
  );
}
