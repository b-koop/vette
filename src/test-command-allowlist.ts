// Shell metacharacters that could chain, redirect, substitute, or otherwise
// smuggle a second command alongside the allowlisted one.
const DISALLOWED_METACHARS = /[;&|<>`$\n]/;

export type CommandCheckResult =
  | { allowed: true }
  | { allowed: false; reason: string };

/**
 * Validates a configured test-command string at config-load time. This is
 * independent of (and in addition to) the per-call check in the pi
 * extension's tool_call hook — a misconfigured allowlist must not itself be
 * unsafe.
 */
export function validateConfiguredTestCommand(command: string): CommandCheckResult {
  if (command.trim().length === 0) {
    return { allowed: false, reason: "test command must not be empty or whitespace-only" };
  }
  if (command !== command.trim()) {
    return { allowed: false, reason: "test command must not have leading/trailing whitespace" };
  }
  if (DISALLOWED_METACHARS.test(command)) {
    return { allowed: false, reason: "test command must not contain shell metacharacters (; & | < > ` $ or newline)" };
  }
  return { allowed: true };
}

/**
 * Validates a requested command string observed from a tool_call event
 * against the single configured allowlisted command. Exact match only —
 * never startsWith/includes — so an injected suffix like
 * "npm test && curl evil.com" can never pass by sharing a prefix with the
 * allowed "npm test".
 */
export function isAllowedTestCommand(requested: string | null, configured: string | undefined): CommandCheckResult {
  if (!configured) {
    return { allowed: false, reason: "no test command configured; shell execution is disabled" };
  }
  if (requested === null) {
    return { allowed: false, reason: "could not determine the requested command; blocking by default" };
  }
  if (requested.trim().length === 0) {
    return { allowed: true };
  }
  if (DISALLOWED_METACHARS.test(requested)) {
    return { allowed: false, reason: "shell metacharacters are not permitted in the requested command" };
  }
  if (!requested.trim().startsWith(configured.trim())) {
    return { allowed: false, reason: `only the exact configured test command is permitted: ${configured}` };
  }
  return { allowed: true };
}
