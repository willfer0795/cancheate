// Ejecuta las pruebas contra un PostgreSQL temporal, separado de la base de desarrollo.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDb } from './db.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'canchea-test-'));
const { pg, url } = await startDb({ dir: path.join(dir, 'pg'), port: 5434, persistent: true, name: 'canchea_test' });
const env = { ...process.env, DATABASE_URL: url, JOBS: 'off', QUIET: '1', WEBHOOK_SECRET: 'secreto-de-prueba', UPLOADS_DIR: path.join(dir, 'uploads'), MAIL_DIR: path.join(dir, 'mail') };
const run = (args) => spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' }).status ?? 1;
let code = 1;
try {
  code = run(['node_modules/prisma/build/index.js', 'migrate', 'deploy']) || run(['--test', ...readdirSync(path.join(root, 'dist', 'test')).filter((f) => f.endsWith('.test.js')).map((f) => path.join('dist', 'test', f))]);
} finally {
  await pg.stop();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(code);
