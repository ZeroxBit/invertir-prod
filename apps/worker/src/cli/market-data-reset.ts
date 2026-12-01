import 'reflect-metadata';

import { createInterface } from 'node:readline';

import { connectForReset } from './connections';
import { runMarketDataReset, type CliIo } from './reset-cli';

/**
 * Punto de entrada de `pnpm --filter @invertir/worker market-data:reset`. La lógica está en
 * `reset-cli.ts`; aquí solo se conectan la terminal y las conexiones reales.
 */
const io: CliIo = {
  print: (text) => console.log(text),
  printError: (text) => console.error(text),
  ask: (question) =>
    new Promise<string>((resolve) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      let answered = false;
      rl.question(question, (answer) => {
        answered = true;
        rl.close();
        resolve(answer);
      });
      // Sin más entrada (EOF o Ctrl+D) la respuesta es vacía, es decir, «no».
      rl.on('close', () => {
        if (!answered) resolve('');
      });
    }),
};

runMarketDataReset({
  argv: process.argv.slice(2),
  env: process.env,
  io,
  connect: connectForReset,
})
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Error inesperado');
    process.exit(1);
  });
