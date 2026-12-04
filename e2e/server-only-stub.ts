// "server-only" lanza fuera de React Server Components. Importar este archivo ANTES que cualquier módulo de src
// que lo use (imports estáticos: se evalúan en orden) lo neutraliza para pruebas unitarias sin navegador.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const serverOnly = Module._resolveFilename("server-only", module);
require.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {} } as NodeJS.Module;
