export const installDir = 'claude-codex-delegation';
export const manifestName = installDir + '/install-manifest.json';
export const pendingName = installDir + '/install-pending.json';
export const settingsName = 'settings.json';
export const claudeName = 'CLAUDE.md';
export const rulesName = 'CODEXDELEGATION.md';
export const packageEntries = [
  'hooks/delegation-guard.mjs',
  'lib/command-parse.mjs',
  'lib/guard-rules.mjs',
  'lib/home-path.mjs',
  'lib/install-files.mjs',
  'lib/install-manifest.mjs',
  'lib/install-plan.mjs',
  'lib/quota-claude.mjs',
  'lib/quota-codex.mjs',
  'lib/quota-core.mjs',
  'lib/state.mjs',
  'agent-quota.mjs',
  'watch-job.mjs',
  'package.json',
];

// Archivos de versiones anteriores que ya no existen en el paquete. Lista cerrada: el instalador
// solo los retira si su hash coincide con el registrado; cualquier otra ruta sigue siendo inválida.
export const RETIRED_FILES = [installDir + '/lib/budget-cmd.mjs'];

const isRecord = (value) => value && typeof value === 'object' && !Array.isArray(value);
const isBool = (value) => typeof value === 'boolean';
const isHash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const knownFiles = new Set([rulesName, ...packageEntries.map((name) => installDir + '/' + name), ...RETIRED_FILES]);
const configNames = new Set([settingsName, claudeName]);

function validEntry(name, entry) {
  const file = name.split('/').pop();
  return isHash(entry.hash) && Array.isArray(entry.backups)
    && (entry.original === null || (isHash(entry.original) && entry.original === entry.backups[0]?.hash))
    && entry.backups.every(({ name: backupName, hash }) =>
      typeof backupName === 'string' && backupName.startsWith(file + '.bak-')
      && /^\d{8}-\d{6}$/.test(backupName.slice(file.length + 5)) && isHash(hash));
}

export function parseManifest(bytes) {
  try {
    const value = JSON.parse(bytes.toString());
    const { version, initial, containers, files, directories, command } = value;
    if (![1, 2].includes(version) || !isRecord(files) || !Array.isArray(directories)
      || !isBool(initial.settingsExisted) || !isBool(initial.claudeMdExisted)
      || !isBool(initial.includeExisted) || !isBool(containers.hooks) || !isBool(containers.preToolUse)
      || (command !== undefined && (typeof command !== 'string'
        || !/^node "[^"\r\n]+[\\/]claude-codex-delegation[\\/]hooks[\\/]delegation-guard\.mjs"$/i.test(command)))) {
      throw new Error();
    }
    // Los manifiestos v1 guardaban los registros de configuración junto a los activos.
    const config = version === 1 ? {} : value.config;
    if (!isRecord(config)) throw new Error();
    const allowedDirs = new Set([installDir, installDir + '/hooks', installDir + '/lib']);
    if (version === 1) allowedDirs.add('');
    for (const [name, entry] of Object.entries(files)) {
      if (version === 1 && configNames.has(name)) {
        config[name] = entry;
        delete files[name];
      } else if (!knownFiles.has(name) || !validEntry(name, entry)) {
        throw new Error();
      }
    }
    if (Object.entries(config).some(([name, entry]) => !configNames.has(name) || !validEntry(name, entry))) {
      throw new Error();
    }
    if (!directories.every((name) => allowedDirs.has(name))) throw new Error();
    return { version: 2, initial, containers, command, files, config, directories: directories.filter(Boolean) };
  } catch {
    throw new Error('El manifiesto de instalación es inválido.');
  }
}
