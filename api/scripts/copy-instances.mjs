// Copia ../public/instances/*.json a api/instances/ antes de compilar (T06).
// La función lee el system prompt (personality) y el bloque ai de SU copia, nunca del navegador:
// así nadie puede cambiar la personalidad ni activar la IA en una instancia que no la tiene.
// Los *.local.json (puntos de prueba privados) no se copian.
import { mkdirSync, readdirSync, copyFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const here = new URL('..', import.meta.url).pathname;
const from = join(here, '..', 'public', 'instances');
const to = join(here, 'instances');
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
const files = readdirSync(from).filter((f) => f.endsWith('.json') && !f.endsWith('.local.json'));
for (const f of files) copyFileSync(join(from, f), join(to, f));
console.log(`Instancias copiadas a api/instances: ${files.join(', ')}`);
