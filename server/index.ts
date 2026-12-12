import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { isGoogleOAuthConfigured } from './auth.js';
import { createPool, runMigrations } from './db.js';

function loadDotEnvIfPresent(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ') || line.startsWith('export\t')) {
      line = line.slice(6).trim();
    }
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

async function main() {
  loadDotEnvIfPresent();

  const pool = createPool();
  await runMigrations(pool);

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidateDistDirs = [
    path.resolve(process.cwd(), 'dist'),
    path.resolve(currentDir, '../dist'),
    path.resolve(currentDir, '../../dist'),
  ];
  const staticDir = candidateDistDirs.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

  const app = createApp(pool, { staticDir });

  const port = Number(process.env.PORT || 3001);
  const host = process.env.HOST || '127.0.0.1';

  const server = app.listen(port, host, () => {
    console.log(
      `FinTrack server listening on http://${host}:${port}${
        staticDir ? ` (serving SPA from ${staticDir})` : ' (API-only mode)'
      }`
    );
    const publicBaseUrl =
      process.env.APP_URL?.trim().replace(/\/+$/, '') || `http://${host}:${port}`;
    if (isGoogleOAuthConfigured()) {
      console.log(`Google OAuth: enabled (callback ${publicBaseUrl}/api/auth/google/callback)`);
    } else {
      console.log(
        'Google OAuth: disabled (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable)'
      );
    }
  });

  // Periodic expired session cleanup (every 6 hours)
  const cleanupInterval = setInterval(() => {
    pool.query('DELETE FROM sessions WHERE expires_at <= NOW()').catch((err) => {
      console.error('Session cleanup failed:', err);
    });
  }, 6 * 60 * 60 * 1000);
  cleanupInterval.unref();

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    clearInterval(cleanupInterval);
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

main().catch((err) => {
  console.error('Failed to start FinTrack server:', err);
  process.exit(1);
});
