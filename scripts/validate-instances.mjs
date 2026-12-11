// Valida public/instances/*.json contra schemas/instance.schema.json (T06).
// Además revisa lo que un JSON Schema no puede: id = nombre del archivo e ids únicos.
// Uso: npm run check:instances   (también corre antes de cada build)
import { readFileSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';

const root = new URL('..', import.meta.url).pathname;
const dir = join(root, 'public', 'instances');
const schema = JSON.parse(readFileSync(join(root, 'schemas', 'instance.schema.json'), 'utf8'));
const validate = new Ajv2020({ allErrors: true, useDefaults: false }).compile(schema);

let failures = 0;
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
for (const file of files) {
  const problems = [];
  let data;
  try {
    data = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch (error) {
    problems.push(`no es JSON válido: ${error.message}`);
  }
  if (data !== undefined) {
    if (!validate(data)) {
      for (const e of validate.errors) problems.push(`${e.instancePath || '(raíz)'} ${e.message}`);
    }
    const expectedId = basename(file, '.json').replace(/\.local$/, '');
    if (data.id !== expectedId) problems.push(`id "${data.id}" debería ser "${expectedId}" (nombre del archivo)`);
    for (const [label, list] of [['points', data.points], ['script.faq', data.script?.faq]]) {
      const ids = (Array.isArray(list) ? list : []).map((x) => x?.id);
      const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
      if (dupes.length) problems.push(`${label}: ids repetidos (${[...new Set(dupes)].join(', ')})`);
    }
  }
  if (problems.length) {
    failures++;
    console.error(`✗ ${file}`);
    for (const p of problems) console.error(`   - ${p}`);
  } else {
    console.log(`✓ ${file}`);
  }
}
if (failures) {
  console.error(`\n${failures} instancia(s) con errores.`);
  process.exit(1);
}
