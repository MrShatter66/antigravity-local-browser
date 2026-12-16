export const MODIFIER_BITS = {
  alt: 1,
  control: 2,
  ctrl: 2,
  meta: 4,
  cmd: 4,
  command: 4,
  win: 4,
  super: 4,
  shift: 8,
};

export const KEY_DEFINITIONS = {
  enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  esc: { key: 'Escape', code: 'Escape', keyCode: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  del: { key: 'Delete', code: 'Delete', keyCode: 46 },
  space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  up: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  down: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  right: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  home: { key: 'Home', code: 'Home', keyCode: 36 },
  end: { key: 'End', code: 'End', keyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
  insert: { key: 'Insert', code: 'Insert', keyCode: 45 },
  f1: { key: 'F1', code: 'F1', keyCode: 112 },
  f2: { key: 'F2', code: 'F2', keyCode: 113 },
  f3: { key: 'F3', code: 'F3', keyCode: 114 },
  f4: { key: 'F4', code: 'F4', keyCode: 115 },
  f5: { key: 'F5', code: 'F5', keyCode: 116 },
  f6: { key: 'F6', code: 'F6', keyCode: 117 },
  f7: { key: 'F7', code: 'F7', keyCode: 118 },
  f8: { key: 'F8', code: 'F8', keyCode: 119 },
  f9: { key: 'F9', code: 'F9', keyCode: 120 },
  f10: { key: 'F10', code: 'F10', keyCode: 121 },
  f11: { key: 'F11', code: 'F11', keyCode: 122 },
  f12: { key: 'F12', code: 'F12', keyCode: 123 },
  control: { key: 'Control', code: 'ControlLeft', keyCode: 17 },
  ctrl: { key: 'Control', code: 'ControlLeft', keyCode: 17 },
  alt: { key: 'Alt', code: 'AltLeft', keyCode: 18 },
  shift: { key: 'Shift', code: 'ShiftLeft', keyCode: 16 },
  meta: { key: 'Meta', code: 'MetaLeft', keyCode: 91 },
};

const PUNCTUATION = {
  '-': { code: 'Minus', keyCode: 189 },
  '=': { code: 'Equal', keyCode: 187 },
  '[': { code: 'BracketLeft', keyCode: 219 },
  ']': { code: 'BracketRight', keyCode: 221 },
  '\\': { code: 'Backslash', keyCode: 220 },
  ';': { code: 'Semicolon', keyCode: 186 },
  "'": { code: 'Quote', keyCode: 222 },
  ',': { code: 'Comma', keyCode: 188 },
  '.': { code: 'Period', keyCode: 190 },
  '/': { code: 'Slash', keyCode: 191 },
  '`': { code: 'Backquote', keyCode: 192 },
};

export function resolveSingleKey(rawKey, modifiersMask = 0) {
  if (!rawKey) {
    throw new Error('Key name must not be empty');
  }
  const trimmed = rawKey === ' ' ? ' ' : rawKey.trim();
  const lower = trimmed.toLowerCase();

  if (KEY_DEFINITIONS[lower]) {
    const def = KEY_DEFINITIONS[lower];
    return {
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode,
      text: modifiersMask & (MODIFIER_BITS.control | MODIFIER_BITS.alt | MODIFIER_BITS.meta) ? undefined : def.text,
    };
  }

  if (trimmed.length === 1) {
    const ch = trimmed;
    const upper = ch.toUpperCase();
    const codePoint = upper.charCodeAt(0);
    let code = '';
    let keyCode = codePoint;
    if (codePoint >= 65 && codePoint <= 90) {
      code = `Key${upper}`;
      keyCode = codePoint;
    } else if (codePoint >= 48 && codePoint <= 57) {
      code = `Digit${ch}`;
      keyCode = codePoint;
    } else if (PUNCTUATION[ch]) {
      code = PUNCTUATION[ch].code;
      keyCode = PUNCTUATION[ch].keyCode;
    }
    const hasCmdModifier = Boolean(modifiersMask & (MODIFIER_BITS.control | MODIFIER_BITS.alt | MODIFIER_BITS.meta));
    const effectiveKey = modifiersMask & MODIFIER_BITS.shift && codePoint >= 65 && codePoint <= 90 ? upper : ch;
    return {
      key: effectiveKey,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      text: hasCmdModifier ? undefined : effectiveKey,
    };
  }

  return {
    key: trimmed,
    code: trimmed,
    windowsVirtualKeyCode: 0,
    nativeVirtualKeyCode: 0,
    text: undefined,
  };
}

export function parseModifiersList(modifiers) {
  let mask = 0;
  if (!Array.isArray(modifiers)) return mask;
  for (const mod of modifiers) {
    const bit = MODIFIER_BITS[String(mod || '').trim().toLowerCase()];
    if (bit) mask |= bit;
  }
  return mask;
}

export function parseKeyCombo(comboStr) {
  if (typeof comboStr !== 'string' || !comboStr.length) {
    throw new Error('key combo must be a non-empty string');
  }

  // Handle literal "+" or literal Space " " key
  if (comboStr === '+' || comboStr === ' ') {
    return {
      modifiers: 0,
      modifierKeys: [],
      ...resolveSingleKey(comboStr, 0),
    };
  }

  const parts = comboStr.split('+').map((p) => (p === '' ? '+' : p === ' ' ? ' ' : p.trim()));
  let modifiers = 0;
  const modifierKeys = [];
  let mainPart = null;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const lower = part.toLowerCase();
    const isLast = i === parts.length - 1;
    if (!isLast && MODIFIER_BITS[lower]) {
      const bit = MODIFIER_BITS[lower];
      if (!(modifiers & bit)) {
        modifiers |= bit;
        modifierKeys.push(resolveSingleKey(lower, 0));
      }
    } else if (isLast) {
      mainPart = part;
    } else {
      throw new Error(`Unknown modifier key "${part}" in combo "${comboStr}"`);
    }
  }

  const mainKey = resolveSingleKey(mainPart, modifiers);
  return {
    modifiers,
    modifierKeys,
    ...mainKey,
  };
}
