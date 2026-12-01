// Genera el cliente de Prisma SOLO si hace falta.
//
// apps/api y apps/worker comparten el mismo cliente generado (el mismo `@prisma/client` del almacén
// de pnpm). Si los dos regeneraran a la vez, o el worker lo reescribiera mientras la API compila,
// uno leería archivos a medio escribir. Turbo ya ejecuta `prisma:generate` de la API antes que el
// del worker (ver turbo.json de esta carpeta); este script evita además el segundo `generate`: si
// el cliente ya se generó con este mismo esquema, no hace nada.
//
// `--force` regenera siempre.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const workerDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = resolve(workerDir, '../../prisma/schema.prisma');
const require = createRequire(resolve(workerDir, 'package.json'));

// El cliente se genera junto al paquete: .../node_modules/@prisma/client -> .../node_modules/.prisma/client
const clientDir = resolve(
  dirname(require.resolve('@prisma/client/package.json')),
  '..',
  '..',
  '.prisma',
  'client',
);
const generatedSchema = resolve(clientDir, 'schema.prisma');

const upToDate =
  !process.argv.includes('--force') &&
  existsSync(resolve(clientDir, 'index.js')) &&
  existsSync(generatedSchema) &&
  readFileSync(generatedSchema, 'utf8') === readFileSync(schemaPath, 'utf8');

if (upToDate) {
  console.log('El cliente de Prisma ya está generado con el esquema actual: no se regenera.');
  process.exit(0);
}

const result = spawnSync(
  'dotenv',
  ['-e', '../../.env', '--', 'prisma', 'generate', '--schema', '../../prisma/schema.prisma'],
  { cwd: workerDir, stdio: 'inherit' },
);
process.exit(result.status ?? 1);
