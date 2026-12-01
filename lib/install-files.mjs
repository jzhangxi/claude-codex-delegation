import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmdirSync,
  unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inspectHomeFile, inspectHomePath } from './home-path.mjs';
import {
  claudeName, installDir, manifestName, packageEntries, parseManifest, rulesName, settingsName,
} from './install-manifest.mjs';
import {
  createdSettingsContainers, parseSettingsText, planClaudeMdChange, planSettingsChange,
  removeClaudeMdLine, removeInstalled,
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

function planCopies(home, claude, source, name, changes) {
  const path = join(claude, name);
  if (lstatSync(source).isDirectory()) {
    const info = inspectHomePath(home, path);
    if (info && !info.isDirectory()) throw new Error('El destino debe ser un directorio: ' + path);
    for (const child of readdirSync(source)) planCopies(home, claude, join(source, child), name + '/' + child, changes);
    return;
  }
  const data = readFileSync(source);
  const before = read(home, path);
  if (!before?.equals(data)) {
    changes.push({ path, name, before, data, message: (before === null ? 'Copiar ' : 'Reemplazar ') + path });
  }
}

function previousData(home, path, entry) {
  if (entry.original === null) return null;
  const before = read(home, join(dirname(path), entry.backups[0].name));
  return before && hash(before) === entry.original ? before : undefined;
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
  for (const [name, entry] of Object.entries(manifest.files)) {
    const path = join(claude, name);
    const before = read(home, path);
    if (before === null || hash(before) === entry.original) continue;
    if (name === claudeName && manifest.initial.includeExisted) continue;

    const matches = hash(before) === entry.hash;
    let data = matches ? previousData(home, path, entry) : undefined;
    if (matches && data === undefined) notices.push('Respaldo ausente o modificado para ' + path + '.');
    if (data === undefined && name === settingsName) {
      const settings = parseSettingsText(before.toString());
      const next = removeInstalled(settings, { guard }, manifest.containers);
      if (isDeepStrictEqual(settings, next)) continue;
      data = !manifest.initial.settingsExisted && !Object.keys(next).length ? null : json(next);
    }
    if (data === undefined && name === claudeName) {
      const text = before.toString();
      const includes = text.split(/\r?\n/).filter((line) => line === '@' + rulesName);
      if (includes.length === 1) {
        const next = removeClaudeMdLine(text, { removeSeparator: matches });
        data = next || (manifest.initial.claudeMdExisted ? '' : null);
      }
    }
    if (data === undefined) {
      notices.push('Conservar ' + path + ' (archivo modificado).');
    } else {
      const config = name === settingsName || name === claudeName;
      const message = name === settingsName ? 'settings.json: quitar de PreToolUse el comando del guard'
        : name === claudeName ? 'CLAUDE.md: quitar la línea @' + rulesName
          : (data === null ? 'Eliminar ' : 'Restaurar ') + path;
      changes.push({ path, name, before, data, message, backup: config && (data !== null || !matches) });
    }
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
  let manifest = before && parseManifest(before);
  const guard = join(claude, installDir, 'hooks', 'delegation-guard.mjs').split(sep).join('/');
  const changes = [];
  const notices = [];
  if (uninstall) {
    if (manifest) planRemoval(home, claude, manifest, guard, changes, notices);
    else if ([installDir, rulesName].some((name) => inspectHomePath(home, join(claude, name)))) {
      notices.push('Conservar los archivos existentes: falta el manifiesto de instalación.');
    }
  } else {
    const settingsPath = join(claude, settingsName);
    const mdPath = join(claude, claudeName);
    const settingsBytes = read(home, settingsPath);
    const mdBytes = read(home, mdPath);
    const settings = parseSettingsText(settingsBytes?.toString() ?? '');
    const settingsPlan = planSettingsChange(settings, { guard });
    const mdPlan = planClaudeMdChange(mdBytes?.toString() ?? '');
    manifest ??= {
      version: 1,
      initial: {
        settingsExisted: settingsBytes !== null, claudeMdExisted: mdBytes !== null, includeExisted: !mdPlan.changed,
      },
      containers: createdSettingsContainers(settings),
      files: {}, directories: [],
    };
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
    for (const name of packageEntries) {
      planCopies(home, claude, join(packageRoot, name), installDir + '/' + name, changes);
    }
    planCopies(home, claude, join(packageRoot, rulesName), rulesName, changes);
  }
  const metadata = (uninstall ? manifest : changes.length) ? {
    path, before, message: (uninstall ? 'Retirar' : 'Registrar') + ' el manifiesto de instalación en ' + path,
  } : null;
  return { claude, changes, notices, manifest, metadata };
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
    for (let dir = dirname(path); dir !== home && !inspectHomePath(home, dir); dir = dirname(dir)) {
      dirs.add(relative(claude, dir).split(sep).join('/'));
    }
  }
  manifest.directories = [...dirs];
}

export function applyInstall(home, { claude, changes, manifest, metadata }, uninstall, nowSec) {
  for (const change of [...changes, metadata]) verifyChange(home, change);
  if (!uninstall) {
    recordDirectories(home, claude, [...changes.map(({ path }) => path), metadata.path], manifest);
    for (const change of changes) {
      const { name, before, data } = change;
      const entry = manifest.files[name] ??= { original: before === null ? null : hash(before), backups: [] };
      entry.hash = hash(data);
      if (before !== null) entry.backups.push(backup(home, change, nowSec));
    }
    verifyChange(home, metadata);
    writeAtomic(home, metadata.path, json(manifest));
  }
  for (const change of changes) {
    verifyChange(home, change);
    if (uninstall && change.backup) backup(home, change, nowSec);
    if (change.data === null) unlinkSync(change.path);
    else writeAtomic(home, change.path, change.data);
  }
  if (uninstall) {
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
}
