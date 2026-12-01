import { pathIdentity } from './home-path.mjs';

const createdContainers = Symbol('createdContainers');
const include = '@CODEXDELEGATION.md';

export function guardCommand(guard) {
  if (/["\\$\x60%!\x00-\x1f\x7f]/.test(guard)) {
    throw new Error('La ruta del guard contiene caracteres inseguros para el comando.');
  }
  return 'node "' + guard + '"';
}

export function createdSettingsContainers(settings) {
  return {
    hooks: !Object.hasOwn(settings, 'hooks'),
    preToolUse: !Object.hasOwn(settings.hooks ?? {}, 'PreToolUse'),
  };
}

export function registeredGuardCommand(settings, guard, command) {
  const fallback = guardCommand(guard);
  const commands = (settings.hooks?.PreToolUse ?? []).flatMap((entry) => Array.isArray(entry?.hooks)
    ? entry.hooks.filter((hook) => hook?.type === 'command').map((hook) => hook.command) : []);
  return commands.find((value) => value === command)
    ?? commands.find((value) => value === fallback)
    ?? commands.find((value) => typeof value === 'string' && value.startsWith('node "')
      && pathIdentity(value) === pathIdentity(fallback));
}

export function planSettingsChange(settings, { guard }) {
  const next = { ...settings };
  const command = guardCommand(guard);
  const entries = settings.hooks?.PreToolUse ?? [];
  const created = settings[createdContainers];
  if (registeredGuardCommand(settings, guard, command)) {
    if (created) Object.defineProperty(next, createdContainers, { value: created });
    return { next, changes: [] };
  }

  next.hooks = {
    ...settings.hooks,
    PreToolUse: [...entries, { matcher: 'Bash|Write|Edit', hooks: [{ type: 'command', command }] }],
  };
  Object.defineProperty(next, createdContainers, {
    value: created ?? createdSettingsContainers(settings),
  });
  return { next, changes: ['settings.json: añadir a PreToolUse (Bash|Write|Edit) el comando ' + command] };
}

export function removeInstalled(settings, { guard, command }, created = settings[createdContainers]) {
  const next = { ...settings };
  const entries = settings.hooks?.PreToolUse;
  if (Array.isArray(entries)) {
    const registered = registeredGuardCommand(settings, guard, command);
    const remaining = entries.flatMap((entry) => {
      if (!Array.isArray(entry?.hooks)) return [entry];
      const hooks = registered
        ? entry.hooks.filter((hook) => hook?.type !== 'command' || hook.command !== registered) : entry.hooks;
      if (hooks.length === entry.hooks.length) return [entry];
      return hooks.length ? [{ ...entry, hooks }] : [];
    });
    next.hooks = { ...settings.hooks, PreToolUse: remaining };
    if (!remaining.length && created?.preToolUse) delete next.hooks.PreToolUse;
  }
  if (created?.hooks && next.hooks && typeof next.hooks === 'object'
    && !Array.isArray(next.hooks) && !Object.keys(next.hooks).length) delete next.hooks;
  return next;
}

export function planClaudeMdChange(text) {
  if (text.split(/\r?\n/).includes(include)) return { next: text, changed: false };

  const eol = text.match(/\r?\n/)?.[0] ?? '\n';
  // Keep the separator fixed so removal can preserve any original final newlines.
  const separator = text ? eol.repeat(2) : '';
  return { next: `${text}${separator}${include}${eol}`, changed: true };
}

export function removeClaudeMdLine(text, { removeSeparator = true } = {}) {
  const parts = text.split(/(\r?\n)/);
  let next = '';
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i] === include) {
      const eol = parts[i + 1] ?? '';
      const lastLine = i + (eol ? 2 : 1) >= parts.length - 1;
      if (removeSeparator && lastLine && eol && next.endsWith(eol + eol)) next = next.slice(0, -2 * eol.length);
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
