import { lstatSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const windows = process.platform === 'win32';
export const realPath = windows ? realpathSync.native : realpathSync;
export const pathIdentity = (path) => windows ? path.replaceAll('\\', '/').toLowerCase() : path;

function rejectUnc(path) {
  if (path.startsWith('\\\\') || (windows && /^[\\/]{2}/.test(path))) {
    throw new Error('No se admite un home con ruta UNC.');
  }
}

export function canonicalHome(path) {
  rejectUnc(path);
  const absolute = resolve(path);
  rejectUnc(absolute);
  const home = realPath(absolute);
  rejectUnc(home);
  if (!statSync(home).isDirectory()) throw new Error('El home debe ser un directorio.');
  return home;
}

// Rechaza enlaces y junctions. Se acepta la ventana entre esta comprobación y la operación posterior.
export function inspectHomePath(home, target) {
  const local = relative(home, target);
  if (!local || isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) {
    throw new Error('El destino debe estar dentro del home.');
  }
  if (pathIdentity(realPath(home)) !== pathIdentity(home)) {
    throw new Error('El home canónico cambió durante la operación.');
  }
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
