// What counts as a secret in the server's environment, and the environment
// without them. Shared by the agent sandbox (ai-runtime.mjs) and the engine
// scripts run for a user (career-ops.ts scriptEnv).

export const SECRET_NAME = /(KEY|TOKEN|SECRET|PASS|PAT|CREDENTIAL|COOKIE|SESSION|AUTH)/i;

/**
 * The environment minus anything secret-looking (session and encryption
 * secrets, the data-repo token, API keys). For scripts run on a user's behalf:
 * they need paths and settings, never the server's secrets.
 */
export function withoutSecrets(env = process.env) {
  const out = {};
  for (const [name, value] of Object.entries(env)) if (!isSecretName(name)) out[name] = value;
  return out;
}

// SECRET_NAME is deliberately broad for the agent sandbox, which starts from an
// allow-list and only uses it to drop extras; here it would remove PATH and
// PLAYWRIGHT_BROWSERS_PATH ("PAT"). Words that can't be part of a harmless
// name match anywhere; short ones only as a whole _WORD_.
const SECRET_ANYWHERE = /(SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|COOKIE|PRIVATE)/i;
const SECRET_WORD = /(^|_)(KEY|KEYS|PAT|PASS|SESSION|AUTH)(_|$)/i;

export function isSecretName(name) {
  return SECRET_ANYWHERE.test(name) || SECRET_WORD.test(name);
}
