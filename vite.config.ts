import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

function firebaseConfigFallbackPlugin(): Plugin {
  return {
    name: 'firebase-config-fallback',
    resolveId(id: string) {
      if (id.endsWith('firebase-applet-config.json')) {
        return '\0firebase-applet-config.json';
      }
    },
    load(id: string) {
      if (id === '\0firebase-applet-config.json') {
        const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
        if (fs.existsSync(configPath)) {
          try {
            return fs.readFileSync(configPath, 'utf-8');
          } catch (e) {
            console.error('Failed to read firebase-applet-config.json from disk:', e);
          }
        }
        return JSON.stringify({
          apiKey: "",
          authDomain: "",
          projectId: "",
          storageBucket: "",
          messagingSenderId: "",
          appId: "",
          firestoreDatabaseId: ""
        });
      }
    }
  };
}

const BASE_ALLOWED_HOSTS = ['localhost', '127.0.0.1'] as const;

// APP_URL is the documented Cloud Run service URL injected at runtime (.env.example).
// When unset, placeholder, or malformed, fail closed to localhost and 127.0.0.1 rather than broadening the allowlist.
export function resolveAllowedHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  const hosts: string[] = [...BASE_ALLOWED_HOSTS];
  const rawAppUrl = env.APP_URL?.trim();

  if (rawAppUrl && rawAppUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(rawAppUrl);
      const hostname = parsed.hostname.trim().toLowerCase();
      const isHttpProtocol = parsed.protocol === 'http:' || parsed.protocol === 'https:';
      const isExactHostname =
        hostname.length > 0 &&
        !hostname.startsWith('.') &&
        !hostname.endsWith('.') &&
        !hostname.includes('..') &&
        !hostname.includes('*') &&
        !hostname.includes('%');

      if (isHttpProtocol && isExactHostname && !hosts.includes(hostname)) {
        hosts.push(hostname);
      }
    } catch {
      // Ignore malformed APP_URL values and keep the minimal loopback allowlist.
    }
  }

  return hosts;
}

export default defineConfig(() => {
  return {
    test: {
      environment: 'jsdom',
      globals: true,
      exclude: [
        '**/node_modules/**',
        '**/dist/**',
        'e2e/**',
        'e2e-runtime/**',
        'src/test/integration/**'
      ],
    },
    plugins: [react(), tailwindcss(), firebaseConfigFallbackPlugin()],
    resolve: {
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'motion/react',
        'recharts',
        'date-fns',
        'clsx',
        'tailwind-merge',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
      ],
    },
    server: {
      allowedHosts: resolveAllowedHosts(process.env),
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
        },
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      hmr: process.env.DISABLE_HMR !== 'true',
      ...(process.env.DISABLE_HMR === 'true' ? { ws: false as const } : {}),
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
