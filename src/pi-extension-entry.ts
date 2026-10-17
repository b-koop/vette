import { loadConfig } from "./config.js";
import registerReviewExtension from "./pi-extension.js";

// This is the file passed to `pi -e ./pi-extension-entry.js`. It stays a
// thin wrapper so the actual hook logic in pi-extension.ts can be unit
// tested directly against a mocked `pi` object and explicit options,
// without needing to go through env-var loading or a real pi process.
export function registerReviewExtensionFromEnv(pi: unknown, env: NodeJS.ProcessEnv = process.env): void {
  loadConfig(env);
  // This host runs the isolated adapter only after the validation response;
  // the model never receives shell access in discovery or validation.
  const extraDirective = env.VETTE_REVIEWER_EXTRA_DIRECTIVE || undefined;
  registerReviewExtension(pi as any, {
    testCommand: undefined,
    maxTestCommandCalls: 0,
    extraDirective,
  });
}

export default function (pi: unknown) {
  registerReviewExtensionFromEnv(pi);
}
