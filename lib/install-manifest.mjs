export const installDir = 'claude-codex-delegation';
export const manifestName = installDir + '/install-manifest.json';
export const settingsName = 'settings.json';
export const claudeName = 'CLAUDE.md';
export const rulesName = 'CODEXDELEGATION.md';
export const packageEntries = ['hooks', 'lib', 'agent-quota.mjs'];

const isRecord = (value) => value && typeof value === 'object' && !Array.isArray(value);
const isBool = (value) => typeof value === 'boolean';
const isHash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isModulePath = (name) => /^(?:hooks|lib)\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.mjs$/.test(name);
const knownFile = (name) => [settingsName, claudeName, rulesName, installDir + '/agent-quota.mjs'].includes(name)
  || (name.startsWith(installDir + '/') && isModulePath(name.slice(installDir.length + 1)));

export function parseManifest(bytes) {
  try {
    const value = JSON.parse(bytes.toString());
    const { initial, containers, files, directories } = value;
    if (value.version !== 1 || !isRecord(files) || !Array.isArray(directories)
      || !isBool(initial.settingsExisted) || !isBool(initial.claudeMdExisted)
      || !isBool(initial.includeExisted) || !isBool(containers.hooks) || !isBool(containers.preToolUse)) {
      throw new Error();
    }
    const allowedDirs = new Set(['', installDir]);
    for (const [name, entry] of Object.entries(files)) {
      const file = name.split('/').pop();
      if (!knownFile(name) || !isHash(entry.hash) || !Array.isArray(entry.backups)
        || (entry.original !== null && (!isHash(entry.original) || !entry.backups.length))
        || !entry.backups.every(({ name: backupName, hash }) =>
          typeof backupName === 'string' && backupName.startsWith(file + '.bak-')
          && /^\d{8}-\d{6}$/.test(backupName.slice(file.length + 5)) && isHash(hash))
        || (entry.original !== null && entry.original !== entry.backups[0].hash)) {
        throw new Error();
      }
      const parts = name.split('/');
      parts.pop();
      while (parts.length) {
        allowedDirs.add(parts.join('/'));
        parts.pop();
      }
    }
    if (!directories.every((name) => allowedDirs.has(name))) throw new Error();
    return value;
  } catch {
    throw new Error('El manifiesto de instalación es inválido.');
  }
}
