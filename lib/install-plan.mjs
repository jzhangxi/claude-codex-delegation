const createdContainers = Symbol('createdContainers');
const guardSuffix = 'claude-codex-delegation/hooks/delegation-guard.mjs"';
const include = '@CODEXDELEGATION.md';

function hasCommand(entry, matches) {
  return Array.isArray(entry?.hooks) && entry.hooks.some((hook) =>
    typeof hook?.command === 'string' && matches(hook.command));
}

export function planSettingsChange(settings, { guard }) {
  const next = { ...settings };
  const command = `node "${guard}"`;
  const entries = settings.hooks?.PreToolUse ?? [];
  const created = settings[createdContainers];
  if (entries.some((entry) => hasCommand(entry, (value) => value === command))) {
    if (created) Object.defineProperty(next, createdContainers, { value: created });
    return { next, changes: [] };
  }

  next.hooks = {
    ...settings.hooks,
    PreToolUse: [...entries, { matcher: 'Bash|Write|Edit', hooks: [{ type: 'command', command }] }],
  };
  Object.defineProperty(next, createdContainers, {
    value: created ?? {
      hooks: !Object.hasOwn(settings, 'hooks'),
      preToolUse: !Object.hasOwn(settings.hooks ?? {}, 'PreToolUse'),
    },
  });
  return { next, changes: [`settings.json: añadir a PreToolUse (Bash|Write|Edit) el comando ${command}`] };
}

export function removeInstalled(settings) {
  const next = { ...settings };
  const entries = settings.hooks?.PreToolUse;
  if (!entries) return next;

  const remaining = entries.filter((entry) => !hasCommand(entry,
    (command) => command.startsWith('node "') && command.endsWith(guardSuffix)));
  if (remaining.length === entries.length) return next;

  next.hooks = { ...settings.hooks, PreToolUse: remaining };
  const created = settings[createdContainers];
  if (!remaining.length && created?.preToolUse) delete next.hooks.PreToolUse;
  if (!Object.keys(next.hooks).length && created?.hooks) delete next.hooks;
  return next;
}

export function planClaudeMdChange(text) {
  if (text.split(/\r?\n/).includes(include)) return { next: text, changed: false };

  const eol = text.match(/\r?\n/)?.[0] ?? '\n';
  // Keep the separator fixed so removal can preserve any original final newlines.
  const separator = text ? eol.repeat(2) : '';
  return { next: `${text}${separator}${include}${eol}`, changed: true };
}

export function removeClaudeMdLine(text) {
  const parts = text.split(/(\r?\n)/);
  let next = '';
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i] === include) {
      const eol = parts[i + 1] ?? '';
      const lastLine = i + (eol ? 2 : 1) >= parts.length - 1;
      if (lastLine && eol && next.endsWith(eol + eol)) next = next.slice(0, -2 * eol.length);
    } else {
      next += parts[i] + (parts[i + 1] ?? '');
    }
  }
  return next;
}

export function parseSettingsText(text) {
  const clean = text.replace(/^\uFEFF/, '');
  if (!clean.trim()) return {};
  try {
    const settings = JSON.parse(clean);
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new TypeError();
    return settings;
  } catch {
    throw new Error('settings.json inválido. Debe contener un objeto JSON.');
  }
}
