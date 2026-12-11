type Environment = Record<string, string | undefined>;

/**
 * Demo mode is a development and preview surface. Production hides it unless
 * an operator explicitly enables it for a review deployment.
 */
export function demoModeEnabled(env: Environment = process.env): boolean {
  const override = env.KINNSO_ENABLE_DEMO?.trim().toLowerCase();
  if (override === 'true') return true;
  if (override === 'false') return false;
  return env.VERCEL_ENV !== 'production';
}
