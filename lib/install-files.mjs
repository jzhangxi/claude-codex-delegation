import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmdirSync,
  unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inspectHomeFile, inspectHomePath } from './home-path.mjs';
import {
  claudeName, installDir, manifestName, packageEntries, parseManifest, pendingName, RETIRED_FILES, rulesName, settingsName,
} from './install-manifest.mjs';
import {
  createdSettingsContainers, parseSettingsText, planClaudeMdChange, planSettingsChange,
  registeredGuardCommand, removeClaudeMdLine, removeInstalled,
} from './install-plan.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const json = (data) => JSON.stringify(data, null, 2) + '\n';
const read = (home, path) => inspectHomeFile(home, path) ? readFileSync(path) : null;

function writeExclusive(path, bytes, mode) {
  const fd = openSync(path, 'wx', mode);
  try {
    try {
      writeFileSync(fd, bytes);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    unlinkSync(path);
    throw error;
  }
}

function writeAtomic(home, path, data) {
  const info = inspectHomeFile(home, path);
  mkdirSync(dirname(path), { recursive: true });
  const temp = join(dirname(path), '.' + basename(path) + '.' + randomUUID() + '.tmp');
  inspectHomePath(home, temp);
  writeExclusive(temp, data, info?.mode);
  try {
    inspectHomeFile(home, path);
    renameSync(temp, path);
  } catch (error) {
    if (inspectHomeFile(home, temp)) unlinkSync(temp);
    throw error;
  }
}

function backup(home, { path, before }, nowSec) {
  const mode = inspectHomeFile(home, path)?.mode;
  for (let sec = nowSec; ; sec += 1) {
    const stamp = new Date(sec * 1000).toISOString().slice(0, 19).replaceAll(':', '').replaceAll('-', '').replace('T', '-');
    const target = path + '.bak-' + stamp;
    if (inspectHomePath(home, target)) continue;
    try {
      writeExclusive(target, before, mode);
      return { name: basename(target), hash: hash(before) };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

function planCopy(home, claude, source, name) {
  const path = join(claude, name);
  if (!lstatSync(source).isFile()) throw new Error('El componente del paquete debe ser un archivo: ' + source);
  const data = readFileSync(source);
  const before = read(home, path);
  return {
    path, name, before, data, hash: hash(data),
    message: (before === null ? 'Copiar ' : 'Reemplazar ') + path,
  };
}

function keptAssets(home, claude, name, managed, notices) {
  const path = join(claude, name);
  const info = inspectHomePath(home, path);
  if (!info) return;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = name + '/' + entry.name;
    if (managed.has(child) || child === manifestName) continue;
    if (entry.isDirectory()) keptAssets(home, claude, child, managed, notices);
    else notices.push('Conservar ' + join(claude, child) + ' (archivo ajeno).');
  }
  if (!managed.has(name)) notices.push('Conservar ' + path + ' (directorio preexistente o ajeno).');
}

function planRemoval(home, claude, manifest, guard, changes, notices) {
  const settingsPath = join(claude, settingsName);
  if (manifest.command || manifest.config[settingsName]) {
    const before = read(home, settingsPath);
    if (before !== null) {
      const settings = parseSettingsText(before.toString());
      const next = removeInstalled(settings, { guard, command: manifest.command }, manifest.containers);
      const empty = manifest.config[settingsName] && !manifest.initial.settingsExisted && !Object.keys(next).length;
      if (empty || !isDeepStrictEqual(settings, next)) {
        changes.push({ path: settingsPath, before, data: empty ? null : json(next),
          message: 'settings.json: quitar de PreToolUse el comando del guard' });
      }
    }
  }
  const mdEntry = manifest.config[claudeName];
  if (mdEntry && !manifest.initial.includeExisted) {
    const path = join(claude, claudeName);
    const before = read(home, path);
    if (before !== null) {
      const text = before.toString();
      const count = text.split(/\r?\n/).filter((line) => line === '@' + rulesName).length;
      if (count > 1) notices.push('Conservar ' + path + ' (varias líneas de inclusión idénticas).');
      if (count <= 1) {
        const next = removeClaudeMdLine(text, { removeSeparator: hash(before) === mdEntry.hash });
        const empty = !manifest.initial.claudeMdExisted && !next;
        if (empty || next !== text) {
          changes.push({ path, before, data: empty ? null : next,
            message: 'CLAUDE.md: quitar la línea @' + rulesName });
        }
      }
    }
  }
  for (const [name, entry] of Object.entries(manifest.files)) {
    const path = join(claude, name);
    const before = read(home, path);
    if (before === null) continue;
    if (hash(before) === entry.hash) changes.push({ path, before, data: null, message: 'Eliminar ' + path });
    else notices.push('Conservar ' + path + ' (archivo modificado).');
  }
  const managed = new Set([...Object.keys(manifest.files), ...manifest.directories]);
  keptAssets(home, claude, installDir, managed, notices);
  const rules = join(claude, rulesName);
  if (!managed.has(rulesName) && inspectHomePath(home, rules)) notices.push('Conservar ' + rules + ' (archivo ajeno).');
}

export function planInstall(home, packageRoot, uninstall) {
  const claude = join(home, '.claude');
  const path = join(claude, manifestName);
  const before = read(home, path);
  const published = before && parseManifest(before);
  const pendingPath = join(claude, pendingName);
  const pending = { path: pendingPath, before: read(home, pendingPath) };
  let manifest = published;
  const guard = join(claude, installDir, 'hooks', 'delegation-guard.mjs').split(sep).join('/');
  const changes = [];
  const notices = [];
  let copies = [];
  const retiredNames = [];
  let command;
  if (uninstall) {
    if (pending.before) throw new Error('Hay una instalación pendiente. Vuelve a ejecutar la instalación antes de desinstalar.');
    if (manifest) planRemoval(home, claude, manifest, guard, changes, notices);
    else if ([installDir, rulesName].some((name) => inspectHomePath(home, join(claude, name)))) {
      notices.push('Conservar los archivos existentes: falta el manifiesto de instalación.');
    }
  } else {
    if (pending.before) manifest = parseManifest(pending.before);
    const settingsPath = join(claude, settingsName);
    const mdPath = join(claude, claudeName);
    const settingsBytes = read(home, settingsPath);
    const mdBytes = read(home, mdPath);
    const settings = parseSettingsText(settingsBytes?.toString() ?? '');
    const settingsPlan = planSettingsChange(settings, { guard });
    const mdPlan = planClaudeMdChange(mdBytes?.toString() ?? '');
    manifest ??= {
      version: 2,
      initial: {
        settingsExisted: settingsBytes !== null, claudeMdExisted: mdBytes !== null, includeExisted: !mdPlan.changed,
      },
      containers: createdSettingsContainers(settings),
      files: {}, config: {}, directories: [],
    };
    command = registeredGuardCommand(settingsPlan.next, guard, manifest.command);
    copies = packageEntries.map((name) => planCopy(home, claude, join(packageRoot, name), installDir + '/' + name));
    copies.push(planCopy(home, claude, join(packageRoot, rulesName), rulesName));
    changes.push(...copies.filter(({ before, data }) => !before?.equals(data)));
    for (const name of RETIRED_FILES) {
      const entry = manifest.files[name];
      if (!entry) continue;
      const retiredPath = join(claude, name);
      const current = read(home, retiredPath);
      if (current !== null && hash(current) === entry.hash) {
        changes.push({ path: retiredPath, name, before: current, data: null, retire: true,
          message: 'Retirar archivo obsoleto ' + retiredPath });
      } else if (current !== null) {
        notices.push('Conservar ' + retiredPath + ' (archivo obsoleto modificado).');
      }
      delete manifest.files[name];
      retiredNames.push(name);
    }
    if (settingsPlan.changes.length) {
      changes.push({
        path: settingsPath, name: settingsName, before: settingsBytes, data: json(settingsPlan.next),
        message: settingsPlan.changes[0],
      });
    }
    if (mdPlan.changed) {
      changes.push({
        path: mdPath, name: claudeName, before: mdBytes, data: mdPlan.next,
        message: 'CLAUDE.md: añadir la línea @' + rulesName,
      });
    }
  }
  const metadata = (uninstall ? manifest : changes.length || pending.before || manifest.command !== command || retiredNames.length) ? {
    path, before, message: (uninstall ? 'Retirar' : 'Registrar') + ' el manifiesto de instalación en ' + path,
  } : null;
  return { claude, changes, copies, command, notices, manifest, metadata, pending };
}

function verifyChange(home, { path, before }) {
  const current = read(home, path);
  if (current === null ? before !== null : before === null || !current.equals(before)) {
    throw new Error(basename(path) + ' cambió después de la vista previa. Vuelve a ejecutar el comando.');
  }
}

function recordDirectories(home, claude, paths, manifest) {
  const dirs = new Set(manifest.directories);
  for (const path of paths) {
    for (let dir = dirname(path); dir !== claude && !inspectHomePath(home, dir); dir = dirname(dir)) {
      dirs.add(relative(claude, dir).split(sep).join('/'));
    }
  }
  manifest.directories = [...dirs];
}

function applyRemoval(home, { claude, changes, manifest, metadata, pending }) {
  for (const change of [...changes, metadata, pending]) verifyChange(home, change);
  for (const change of changes) {
    verifyChange(home, change);
    if (change.data === null) unlinkSync(change.path);
    else writeAtomic(home, change.path, change.data);
  }
  verifyChange(home, metadata);
  unlinkSync(metadata.path);
  for (const name of [...manifest.directories].sort((a, b) => b.length - a.length)) {
    const path = join(claude, name);
    if (!inspectHomePath(home, path)?.isDirectory()) continue;
    try {
      rmdirSync(path);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
    }
  }
}

export function applyInstall(home, plan, uninstall, nowSec) {
  if (uninstall) return applyRemoval(home, plan);
  const { claude, copies, command, manifest, metadata, pending } = plan;
  const retire = plan.changes.filter((change) => change.retire);
  const changes = plan.changes.filter((change) => !change.retire);
  const done = [];
  let activated = false;
  try {
    for (const change of [...retire, ...changes, metadata, pending]) verifyChange(home, change);
    // Se borra antes de publicar el registro: si se interrumpe, el manifiesto anterior aún lo lista.
    for (const change of retire) {
      unlinkSync(change.path);
      done.push('Retirado ' + change.path);
    }
    recordDirectories(home, claude, [...changes.map(({ path }) => path), pending.path], manifest);
    manifest.command = command;
    for (const change of changes) {
      const { name, before, data } = change;
      const records = change.hash ? manifest.files : manifest.config;
      const original = before === null ? null : hash(before);
      const entry = records[name] ??= { original, backups: [] };
      const installedHash = change.hash ?? hash(data);
      if (before !== null && !(pending.before && entry.hash === installedHash && entry.backups.at(-1)?.hash === original)) {
        const saved = backup(home, change, nowSec);
        entry.backups.push(saved);
        done.push('Respaldo guardado: ' + join(dirname(change.path), saved.name));
      }
      entry.hash = installedHash;
    }
    // Guarda la propiedad inicial para reintentar incluso si se interrumpe la activación.
    const staged = json(manifest);
    verifyChange(home, pending);
    writeAtomic(home, pending.path, staged);
    done.push('Registro pendiente guardado: ' + pending.path);
    for (const change of changes.filter(({ hash }) => hash)) {
      verifyChange(home, change);
      writeAtomic(home, change.path, change.data);
      done.push('Copiado ' + change.path);
    }
    for (const copy of copies) {
      const current = read(home, copy.path);
      if (current === null || hash(current) !== copy.hash) {
        throw new Error('No coincide el hash del componente: ' + copy.path);
      }
    }
    for (const change of changes.filter(({ hash }) => !hash)) {
      verifyChange(home, change);
      writeAtomic(home, change.path, change.data);
      activated = true;
      done.push('Aplicado en ' + change.path);
    }
    verifyChange(home, { ...pending, before: Buffer.from(staged) });
    verifyChange(home, metadata);
    renameSync(pending.path, metadata.path);
  } catch (error) {
    throw new Error([error.message, ...(!activated ? ['Configuración intacta.'] : []), ...done].join('\n'));
  }
}
