// Compila la web. En algunos equipos con Windows y Node 24, `ng build` termina pero su proceso queda abierto;
// aquí se cierra ese proceso (solo ese) cuando Angular ya informó el resultado.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ng = spawn(process.execPath, ['node_modules/@angular/cli/bin/ng.js', 'build', ...process.argv.slice(2)], { cwd: web, env: { NG_CLI_ANALYTICS: 'false', ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
let tail = '', timer;
const read = (out) => (d) => {
  out.write(d);
  tail = (tail + d).slice(-4000);
  const r = /bundle generation (complete|failed)/.exec(tail);
  // La salida ya está escrita cuando aparece el mensaje; se dan 3 segundos para los avisos finales.
  if (r && !timer) timer = setTimeout(() => { ng.removeAllListeners('exit'); ng.kill(); process.exit(r[1] === 'complete' ? 0 : 1); }, 3000);
};
ng.stdout.on('data', read(process.stdout));
ng.stderr.on('data', read(process.stderr));
ng.on('exit', (code) => process.exit(code ?? 1));
