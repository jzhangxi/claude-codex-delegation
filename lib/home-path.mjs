import { lstatSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

export function canonicalHome(path) {
  const home = realpathSync(path);
  if (!statSync(home).isDirectory()) throw new Error('El home debe ser un directorio.');
  return home;
}

// Walk from the canonical home so even a dangling link or a junction is rejected.
export function inspectHomePath(home, target) {
  const local = relative(home, target);
  if (!local || isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) {
    throw new Error('El destino debe estar dentro del home.');
  }
  if (realpathSync(home) !== home) throw new Error('El home canónico cambió durante la operación.');
  const parts = local.split(sep);
  let current = home;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (!info) return undefined;
    if (info.isSymbolicLink()) throw new Error('No se permiten enlaces simbólicos ni junctions: ' + current);
    if (index === parts.length - 1) return info;
    if (!info.isDirectory()) throw new Error('El destino requiere un directorio: ' + current);
  }
}

export function inspectHomeFile(home, path) {
  const info = inspectHomePath(home, path);
  if (info && !info.isFile()) throw new Error('El destino debe ser un archivo: ' + path);
  return info;
}
