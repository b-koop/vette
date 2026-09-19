import { loadConfig } from "./config.js";
import registerReviewExtension from "./pi-extension.js";

// This is the file passed to `pi -e ./pi-extension-entry.js`. It stays a
// thin wrapper so the actual hook logic in pi-extension.ts can be unit
// tested directly against a mocked `pi` object and explicit options,
// without needing to go through env-var loading or a real pi process.
export default function (pi: unknown) {
  const config = loadConfig();
  // Read directly from the environment rather than threading through
  // Config: this is per-invocation reviewer-lane state (see run-review.ts),
  // not a run-wide setting, and doesn't belong on the shared Config type.
  const extraDirective = process.env.VETTE_REVIEWER_EXTRA_DIRECTIVE || undefined;
  registerReviewExtension(pi as any, {
    testCommand: config.testCommand,
    maxTestCommandCalls: config.maxTestCommandCalls,
    extraDirective,
  });
}
