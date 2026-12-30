// Arranque local en un paso: base de datos, migraciones, datos de demostración (solo si está vacía) y API con la web compilada.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDb } from './db.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { pg, url } = process.env.DATABASE_URL ? { pg: null, url: process.env.DATABASE_URL } : await startDb();
const env = { ...process.env, DATABASE_URL: url };
const run = (args) => { const r = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' }); if (r.status) throw new Error(`Falló: ${args.join(' ')}`); };

let child;
const stop = async (code = 0) => { child?.kill(); await pg?.stop(); process.exit(code); };
try {
  run(['node_modules/prisma/build/index.js', 'migrate', 'deploy']);
  if (!process.env.NO_SEED) run(['dist/seed/seed.js', ...process.argv.slice(2).filter((x) => x === '--reset')]);
  child = spawn(process.execPath, ['dist/main.js'], { cwd: root, env, stdio: 'inherit' });
  child.on('exit', (c) => stop(c ?? 0));
  process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop());
} catch (e) { console.error(e.message); await stop(1); }
