import { classifyStartupFailure } from './startupDiagnostics';

export interface ImportRetryOptions {
  retries?: number;
  delayMs?: number;
  devModuleUrl?: string;
}

export function isModuleLoadError(error: unknown): boolean {
  return classifyStartupFailure(error) === 'module_load_error';
}

function getViteDevModuleFallbackUrl(devModuleUrl: string | undefined, attempt: number): string | null {
  if (!devModuleUrl || typeof window === 'undefined') {
    return null;
  }
  const metaEnv = (import.meta as unknown as {
    env?: { DEV?: boolean; MODE?: string; VITEST?: boolean };
  }).env;
  if (!metaEnv?.DEV || metaEnv?.MODE === 'test' || metaEnv?.VITEST) {
    return null;
  }
  const separator = devModuleUrl.includes('?') ? '&' : '?';
  return `${devModuleUrl}${separator}retry=${attempt}&t=${Date.now()}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a dynamic ES module import with bounded exponential backoff retries.
 * When running under Vite dev mode, subsequent retries bypass Chromium's cached
 * rejected ES ModuleMap entry by appending a dev cache-buster query string.
 */
export async function importWithRetry<T>(
  importer: () => Promise<T>,
  options: ImportRetryOptions = {}
): Promise<T> {
  const retries = options.retries ?? 2;
  const delayMs = options.delayMs ?? 350;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      if (attempt > 0) {
        await sleep(delayMs * attempt);
        const devFallbackUrl = getViteDevModuleFallbackUrl(options.devModuleUrl, attempt);
        if (devFallbackUrl) {
          return (await import(/* @vite-ignore */ devFallbackUrl)) as T;
        }
      }
      return await importer();
    } catch (error) {
      lastError = error;
      if (!isModuleLoadError(error) || attempt === retries) {
        throw error;
      }
    }
  }

  throw lastError;
}

/**
 * Best-effort background prewarm helper that never triggers unhandledrejection.
 */
export function prewarmModule(loader: () => Promise<unknown>): void {
  try {
    void loader().catch(() => {});
  } catch {
    // Ignore synchronous failures during speculative prewarm
  }
}
