// PostgreSQL real para desarrollo, sin instalar nada en el sistema.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function startDb({ dir = path.join(root, '.pgdata'), port = 5433, persistent = true, name = 'canchea' } = {}) {
  const pg = new EmbeddedPostgres({
    databaseDir: dir, user: 'canchea', password: 'canchea', port, persistent,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {}, onError: (e) => { if (/FATAL|PANIC/.test(String(e))) console.error(String(e)); },
  });
  if (!existsSync(path.join(dir, 'PG_VERSION'))) await pg.initialise();
  await pg.start();
  const c = pg.getPgClient();
  await c.connect();
  const { rowCount } = await c.query('select 1 from pg_database where datname=$1', [name]);
  if (!rowCount) await c.query(`create database "${name}"`);
  await c.end();
  return { pg, url: `postgresql://canchea:canchea@localhost:${port}/${name}` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { pg, url } = await startDb();
  console.log(`PostgreSQL listo en ${url}`);
  const stop = async () => { await pg.stop(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  setInterval(() => {}, 1 << 30);
}