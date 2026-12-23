const SHARED_HELPERS = `
function ensureState() {
  if (!window.__agyBrowserState) {
    window.__agyBrowserState = {
      refs: new Map(),
      counter: 0,
    };
  }
  return window.__agyBrowserState;
}

function getFrameOffset(doc) {
  let ox = 0;
  let oy = 0;
  let win = doc && doc.defaultView;
  let guard = 0;
  while (win && win !== window && guard < 12) {
    guard++;
    try {
      const fe = win.frameElement;
      if (!fe) break;
      const r = fe.getBoundingClientRect();
      const cs = fe.ownerDocument.defaultView.getComputedStyle(fe);
      ox += r.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0);
      oy += r.top + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0);
      win = fe.ownerDocument.defaultView;
    } catch {
      break;
    }
  }
  return { ox, oy };
}

function getElementViewportRect(el) {
  const { ox, oy } = getFrameOffset(el.ownerDocument);
  const rects = el.getClientRects ? Array.from(el.getClientRects()) : [];
  const validRect = rects.find((r) => r.width > 0.5 && r.height > 0.5) || el.getBoundingClientRect();
  return {
    x: Math.round(validRect.left + ox),
    y: Math.round(validRect.top + oy),
    pageX: Math.round(validRect.left + ox + window.scrollX),
    pageY: Math.round(validRect.top + oy + window.scrollY),
    width: Math.round(validRect.width),
    height: Math.round(validRect.height),
    cx: Math.round(validRect.left + ox + validRect.width / 2),
    cy: Math.round(validRect.top + oy + validRect.height / 2),
  };
}

function isElementVisible(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.id === '__agy_som_overlay__') return false;
  const win = el.ownerDocument && el.ownerDocument.defaultView;
  if (!win) return false;
  const style = win.getComputedStyle(el);
  if (!style) return false;
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  if (parseFloat(style.opacity) === 0) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0.5 && rect.height <= 0.5) return false;
  return true;
}

function getAccessibleLabel(el) {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy && el.ownerDocument) {
    const parts = labelledBy
      .split(/\\s+/)
      .map((id) => {
        const node = el.ownerDocument.getElementById(id);
        return node ? (node.innerText || node.textContent || '').trim() : '';
      })
      .filter(Boolean);
    if (parts.length) return parts.join(' ');
  }
  if (el.id && el.ownerDocument) {
    try {
      const labelEl = el.ownerDocument.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (labelEl) {
        const txt = (labelEl.innerText || labelEl.textContent || '').trim();
        if (txt) return txt;
      }
    } catch {
      // ignore
    }
  }
  const wrappingLabel = el.closest ? el.closest('label') : null;
  if (wrappingLabel && wrappingLabel !== el) {
    const txt = (wrappingLabel.innerText || wrappingLabel.textContent || '').trim();
    if (txt) return txt;
  }
  const placeholder = el.getAttribute('placeholder');
  if (placeholder && placeholder.trim()) return placeholder.trim();
  const title = el.getAttribute('title');
  if (title && title.trim()) return title.trim();
  const alt = el.getAttribute('alt');
  if (alt && alt.trim()) return alt.trim();
  return '';
}

function compactText(str, maxLen = 100) {
  const s = String(str || '').replace(/\\s+/g, ' ').trim();
  return s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s;
}

const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'textbox', 'checkbox', 'radio', 'switch',
  'combobox', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
  'tab', 'option', 'searchbox', 'slider', 'spinbutton', 'treeitem'
]);

function getImplicitRole(el) {
  const explicit = (el.getAttribute && el.getAttribute('role') || '').trim().toLowerCase();
  if (explicit) return explicit;
  const tag = (el.tagName || '').toLowerCase();
  if (tag === 'button') return 'button';
  if (tag === 'a' && el.hasAttribute('href')) return 'link';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'select') return 'combobox';
  if (tag === 'option') return 'option';
  if (/^h[1-6]$/.test(tag)) return 'heading';
  if (tag === 'input') {
    const t = (el.getAttribute('type') || 'text').toLowerCase();
    if (t === 'button' || t === 'submit' || t === 'reset') return 'button';
    if (t === 'checkbox') return 'checkbox';
    if (t === 'radio') return 'radio';
    if (t === 'search') return 'searchbox';
    if (t === 'range') return 'slider';
    if (t === 'number') return 'spinbutton';
    return 'textbox';
  }
  if (el.isContentEditable) return 'textbox';
  return '';
}

function isInteractiveElement(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'button' || tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'summary') {
    return true;
  }
  if (tag === 'a' && (el.hasAttribute('href') || el.hasAttribute('onclick') || el.getAttribute('role') === 'button')) {
    return true;
  }
  if (el.isContentEditable && (!el.parentElement || !el.parentElement.isContentEditable)) return true;
  const role = (el.getAttribute('role') || '').toLowerCase();
  if (INTERACTIVE_ROLES.has(role)) return true;
  if (el.hasAttribute('onclick')) return true;
  const tabIndexAttr = el.getAttribute('tabindex');
  if (tabIndexAttr !== null && Number.parseInt(tabIndexAttr, 10) >= 0) return true;
  const win = el.ownerDocument && el.ownerDocument.defaultView;
  if (win && (tag === 'div' || tag === 'span' || tag === 'li' || tag === 'label' || tag === 'svg' || tag === 'img')) {
    const cs = win.getComputedStyle(el);
    if (cs && cs.cursor === 'pointer') {
      const parentCs = el.parentElement ? win.getComputedStyle(el.parentElement) : null;
      if (!parentCs || parentCs.cursor !== 'pointer') {
        return true;
      }
    }
  }
  return false;
}

function collectAllElements(rootNode, out = [], includeIframes = true) {
  if (!rootNode) return out;
  const children = rootNode.children || [];
  for (let i = 0; i < children.length; i++) {
    const el = children[i];
    if (el.id === '__agy_som_overlay__') continue;
    out.push(el);
    if (el.shadowRoot) {
      collectAllElements(el.shadowRoot, out, includeIframes);
    }
    if (includeIframes && el.tagName && el.tagName.toLowerCase() === 'iframe') {
      try {
        if (el.contentDocument && el.contentDocument.documentElement) {
          collectAllElements(el.contentDocument.documentElement, out, includeIframes);
        }
      } catch {
        // cross-origin iframe
      }
    }
    collectAllElements(el, out, includeIframes);
  }
  return out;
}

function querySelectorShadowAware(selector, root = document) {
  if (!selector) return [];
  const parts = selector.split('>>>').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 1) {
    try {
      const direct = Array.from(root.querySelectorAll(parts[0]));
      if (direct.length > 0) return direct;
    } catch {
      return [];
    }
    // Also search inside open shadow roots and same-origin iframes
    const found = [];
    const all = collectAllElements(root === document ? document.documentElement : root, [], true);
    for (const el of all) {
      if (el.shadowRoot) {
        try {
          found.push(...Array.from(el.shadowRoot.querySelectorAll(parts[0])));
        } catch {
          // ignore
        }
      }
      if (el.tagName && el.tagName.toLowerCase() === 'iframe') {
        try {
          if (el.contentDocument) {
            found.push(...Array.from(el.contentDocument.querySelectorAll(parts[0])));
          }
        } catch {
          // ignore
        }
      }
    }
    return found;
  }

  let currentRoots = [root];
  for (let idx = 0; idx < parts.length; idx++) {
    const seg = parts[idx];
    const nextMatches = [];
    for (const r of currentRoots) {
      try {
        nextMatches.push(...Array.from(r.querySelectorAll(seg)));
      } catch {
        // ignore
      }
    }
    if (idx === parts.length - 1) return nextMatches;
    const nextRoots = [];
    for (const m of nextMatches) {
      if (m.shadowRoot) nextRoots.push(m.shadowRoot);
      if (m.tagName && m.tagName.toLowerCase() === 'iframe') {
        try {
          if (m.contentDocument) nextRoots.push(m.contentDocument);
        } catch {
          // ignore
        }
      }
    }
    currentRoots = nextRoots;
  }
  return [];
}

function findElementByLocator(locator) {
  const state = ensureState();
  const nth = Number.isInteger(locator.nth) && locator.nth >= 0 ? locator.nth : 0;

  if (locator.ref) {
    const entry = state.refs.get(String(locator.ref).trim());
    const el = entry ? entry.deref() : null;
    if (el && el.isConnected) return el;
    return null;
  }

  if (locator.selector) {
    const matches = querySelectorShadowAware(locator.selector, document);
    if (!matches.length) return null;
    if (locator.preferVisible !== false) {
      const visible = matches.filter(isElementVisible);
      if (visible[nth]) return visible[nth];
    }
    return matches[nth] || null;
  }

  if (locator.xpath) {
    const evalXPathInDoc = (doc) => {
      const out = [];
      try {
        const snap = doc.evaluate(
          locator.xpath,
          doc,
          null,
          XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
          null
        );
        for (let i = 0; i < snap.snapshotLength; i++) {
          const node = snap.snapshotItem(i);
          if (node && node.nodeType === 1) out.push(node);
        }
      } catch {
        // ignore invalid xpath on doc
      }
      return out;
    };
    const matches = evalXPathInDoc(document);
    if (matches[nth]) return matches[nth];
    const all = collectAllElements(document.documentElement, [], true);
    for (const el of all) {
      if (el.tagName && el.tagName.toLowerCase() === 'iframe') {
        try {
          if (el.contentDocument) {
            matches.push(...evalXPathInDoc(el.contentDocument));
          }
        } catch {
          // cross-origin iframe
        }
      }
    }
    return matches[nth] || null;
  }

  if (locator.role || locator.text) {
    const wantRole = locator.role ? String(locator.role).trim().toLowerCase() : '';
    const needle = locator.text ? String(locator.text).trim() : '';
    const needleLower = needle.toLowerCase();
    const exact = Boolean(locator.exact);
    const all = collectAllElements(document.documentElement, [], true).filter(isElementVisible);
    const matchesText = (el) => {
      if (!needle) return true;
      const candidates = [
        (el.innerText || '').trim(),
        getAccessibleLabel(el),
        typeof el.value === 'string' ? el.value.trim() : '',
      ].filter(Boolean);
      return candidates.some((c) => {
        if (exact) return c === needle;
        return c.toLowerCase().includes(needleLower);
      });
    };

    if (wantRole) {
      const roleMatches = all.filter((el) => getImplicitRole(el) === wantRole && matchesText(el));
      return roleMatches[nth] || null;
    }

    const interactiveMatches = all.filter((el) => isInteractiveElement(el) && matchesText(el));
    if (interactiveMatches[nth]) return interactiveMatches[nth];

    // Prefer leaf-most elements when matching non-interactive text
    const generalMatches = all.filter(matchesText);
    const leafMatches = generalMatches.filter(
      (el) => !Array.from(el.children || []).some((ch) => isElementVisible(ch) && matchesText(ch))
    );
    const pool = leafMatches.length ? leafMatches : generalMatches;
    return pool[nth] || null;
  }

  return null;
}
`;

export const REMOVE_OVERLAY_EXPRESSION = `(() => {
  const existing = document.getElementById('__agy_som_overlay__');
  if (existing) existing.remove();
  return true;
})()`;

export function buildSnapshotExpression({
  mode = 'interactive',
  rootSelector = null,
  maxChars = 24000,
  annotate = false,
} = {}) {
  const opts = JSON.stringify({ mode, rootSelector, maxChars, annotate });
  return `(() => {
    ${SHARED_HELPERS}
    const opts = ${opts};
    const state = ensureState();
    state.refs = new Map();
    state.counter = 0;

    const existingOverlay = document.getElementById('__agy_som_overlay__');
    if (existingOverlay) existingOverlay.remove();

    const rootEl = opts.rootSelector
      ? querySelectorShadowAware(opts.rootSelector, document)[0]
      : document.documentElement;
    if (!rootEl) {
      return { error: 'Root selector not found: ' + opts.rootSelector };
    }

    const header = {
      title: document.title || '',
      url: location.href,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scroll: {
        x: Math.round(window.scrollX),
        y: Math.round(window.scrollY),
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      },
    };

    if (opts.mode === 'html') {
      const html = (rootEl.outerHTML || '').slice(0, opts.maxChars);
      return { ...header, mode: 'html', interactiveCount: 0, text: html, elements: [] };
    }

    if (opts.mode === 'text') {
      const rawText = (rootEl === document.documentElement && document.body ? document.body.innerText : rootEl.innerText) || '';
      return {
        ...header,
        mode: 'text',
        interactiveCount: 0,
        text: rawText.slice(0, opts.maxChars),
        elements: [],
      };
    }

    const allElements = [rootEl, ...collectAllElements(rootEl, [], true)];
    const interactive = [];
    const headings = [];
    const seen = new Set();

    for (const el of allElements) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (!isElementVisible(el)) continue;

      const tag = el.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        const txt = compactText(el.innerText || el.textContent || '', 120);
        if (txt) headings.push(tag.toUpperCase() + ': ' + txt);
      }

      if (!isInteractiveElement(el)) continue;

      const ref = 'e' + (++state.counter);
      state.refs.set(ref, new WeakRef(el));

      const rect = getElementViewportRect(el);
      const role = el.getAttribute('role') || '';
      const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
      const label = compactText(getAccessibleLabel(el), 90);
      const text = compactText(el.innerText || (tag === 'input' && (type === 'button' || type === 'submit') ? el.value : '') || '', 90);
      const ariaPressed = el.getAttribute('aria-pressed');
      const ariaExpanded = el.getAttribute('aria-expanded');
      const ariaSelected = el.getAttribute('aria-selected');
      const ariaChecked = el.getAttribute('aria-checked');
      const ariaCurrent = el.getAttribute('aria-current');
      const item = {
        ref,
        tag,
        ...(type ? { type } : {}),
        ...(role ? { role } : {}),
        ...(label && label !== text ? { label } : {}),
        ...(text ? { text } : {}),
        ...(tag === 'a' && el.getAttribute('href') ? { href: compactText(el.getAttribute('href'), 120) } : {}),
        ...(el.disabled || el.getAttribute('aria-disabled') === 'true' ? { disabled: true } : {}),
        ...(ariaPressed !== null ? { pressed: ariaPressed } : {}),
        ...(ariaExpanded !== null ? { expanded: ariaExpanded } : {}),
        ...(ariaSelected !== null ? { selected: ariaSelected } : {}),
        ...(ariaChecked !== null ? { ariaChecked } : {}),
        ...(ariaCurrent && ariaCurrent !== 'false' ? { current: ariaCurrent } : {}),
        ...(el.ownerDocument !== document ? { inIframe: true } : {}),
        ...(el.getRootNode && el.getRootNode().nodeType === 11 && el.getRootNode().host ? { inShadowDom: true } : {}),
        rect,
      };

      if (tag === 'input' || tag === 'textarea') {
        if (type === 'checkbox' || type === 'radio') {
          item.checked = Boolean(el.checked);
        } else if (type === 'password') {
          item.value = el.value ? '***' : '';
        } else if (type !== 'button' && type !== 'submit') {
          item.value = compactText(el.value || '', 80);
        }
        const ph = el.getAttribute('placeholder');
        if (ph) item.placeholder = compactText(ph, 60);
      } else if (tag === 'select') {
        item.value = el.value;
        item.options = Array.from(el.options || []).slice(0, 20).map((o) => ({
          value: o.value,
          label: compactText(o.text, 50),
          selected: o.selected,
        }));
      } else if (el.isContentEditable) {
        item.contentEditable = true;
        item.value = compactText(el.innerText || '', 80);
      }

      interactive.push(item);
    }

    if (opts.annotate) {
      const overlay = document.createElement('div');
      overlay.id = '__agy_som_overlay__';
      overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
      for (const item of interactive) {
        const r = item.rect;
        if (r.x + r.width < 0 || r.y + r.height < 0 || r.x > window.innerWidth || r.y > window.innerHeight) {
          continue;
        }
        const box = document.createElement('div');
        box.style.cssText =
          'position:fixed;left:' + r.x + 'px;top:' + r.y + 'px;width:' + Math.max(r.width, 8) + 'px;height:' + Math.max(r.height, 8) +
          'px;border:1.5px solid #ef4444;box-sizing:border-box;pointer-events:none;';
        const badge = document.createElement('span');
        badge.textContent = item.ref;
        badge.style.cssText =
          'position:absolute;left:-1px;top:-15px;background:#ef4444;color:#ffffff;font:700 10px/12px ui-monospace,Consolas,monospace;padding:1px 4px;border-radius:3px;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,0.4);';
        if (r.y < 18) badge.style.top = '0px';
        box.appendChild(badge);
        overlay.appendChild(box);
      }
      (document.body || document.documentElement).appendChild(overlay);
    }

    const lines = [];
    lines.push('Page: ' + (header.title || '(untitled)'));
    lines.push('URL: ' + header.url);
    lines.push('Viewport: ' + header.viewport.width + 'x' + header.viewport.height +
      ' | Scroll: (' + header.scroll.x + ',' + header.scroll.y + ') / (' + header.scroll.width + 'x' + header.scroll.height + ')');

    if (headings.length) {
      lines.push('');
      lines.push('Headings:');
      for (const h of headings.slice(0, 20)) lines.push('  - ' + h);
    }

    lines.push('');
    lines.push('Interactive Elements (' + interactive.length + '):');
    for (const it of interactive) {
      const tagDesc = it.tag + (it.type ? '[type=' + it.type + ']' : '') + (it.role ? '[role=' + it.role + ']' : '');
      const attrs = [];
      if (it.label) attrs.push('label=' + JSON.stringify(it.label));
      if (it.text) attrs.push(JSON.stringify(it.text));
      if (it.placeholder) attrs.push('placeholder=' + JSON.stringify(it.placeholder));
      if (typeof it.value === 'string' && it.value.length > 0) attrs.push('value=' + JSON.stringify(it.value));
      if (typeof it.checked === 'boolean') attrs.push('checked=' + it.checked);
      else if (it.ariaChecked !== undefined) attrs.push('checked=' + it.ariaChecked);
      if (it.pressed !== undefined) attrs.push('pressed=' + it.pressed);
      if (it.expanded !== undefined) attrs.push('expanded=' + it.expanded);
      if (it.selected !== undefined) attrs.push('selected=' + it.selected);
      if (it.current !== undefined) attrs.push('current=' + it.current);
      if (it.disabled) attrs.push('disabled');
      if (it.href) attrs.push('href=' + JSON.stringify(it.href));
      if (it.options) attrs.push('options=[' + it.options.map((o) => (o.selected ? '*' : '') + o.value + ':' + o.label).join(', ') + ']');
      if (it.inShadowDom) attrs.push('[shadow]');
      if (it.inIframe) attrs.push('[iframe]');
      lines.push('  [' + it.ref + '] <' + tagDesc + '> ' + attrs.join(' ') + ' @(' + it.rect.cx + ',' + it.rect.cy + ')');
    }

    const bodyText = ((rootEl === document.documentElement && document.body ? document.body.innerText : rootEl.innerText) || '').trim();
    if (bodyText) {
      const limit = opts.mode === 'full' ? Math.max(4000, opts.maxChars - lines.join('\\n').length - 100) : 2500;
      if (limit > 100) {
        lines.push('');
        lines.push(opts.mode === 'full' ? 'Page Text:' : 'Visible Text Excerpt:');
        lines.push(bodyText.slice(0, limit));
      }
    }

    let formatted = lines.join('\\n');
    if (formatted.length > opts.maxChars) {
      formatted = formatted.slice(0, opts.maxChars - 30) + '\\n... [truncated]';
    }

    return {
      ...header,
      mode: opts.mode,
      interactiveCount: interactive.length,
      text: formatted,
      elements: interactive,
    };
  })()`;
}

export function buildResolveTargetExpression(locator = {}) {
  const locJson = JSON.stringify(locator);
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    const el = findElementByLocator(locator);
    if (!el) {
      return { found: false, reason: 'No element matched locator: ' + JSON.stringify(locator) };
    }
    if (locator.scrollIntoView !== false && el.scrollIntoView) {
      try {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      } catch {
        el.scrollIntoView();
      }
    }
    if (locator.focus) {
      try { el.focus(); } catch {}
    }
    if (locator.jsClick) {
      try { el.click(); } catch {}
    }
    const rect = getElementViewportRect(el);
    return {
      found: true,
      x: rect.cx,
      y: rect.cy,
      rect,
      tag: el.tagName.toLowerCase(),
      type: el.tagName.toLowerCase() === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '',
      isContentEditable: Boolean(el.isContentEditable),
      text: compactText(el.innerText || el.value || getAccessibleLabel(el), 100),
    };
  })()`;
}

export function buildLocateElementObjectExpression(locator = {}) {
  const locJson = JSON.stringify({ ...locator, preferVisible: false });
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    return findElementByLocator(locator);
  })()`;
}

export function buildPrepareInputExpression(locator = {}, { clear = true } = {}) {
  const locJson = JSON.stringify(locator);
  const clearFlag = Boolean(clear);
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    const el = (locator.ref || locator.selector || locator.role || locator.text || locator.xpath)
      ? findElementByLocator(locator)
      : document.activeElement;
    if (!el || el === document.body) {
      return { found: false, reason: 'No target input element found or focused' };
    }
    if (el.scrollIntoView) {
      try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
    }
    try { el.focus(); } catch {}
    const tag = el.tagName.toLowerCase();
    const rect = getElementViewportRect(el);

    if (${clearFlag}) {
      if (tag === 'input' || tag === 'textarea') {
        const proto = tag === 'textarea'
          ? el.ownerDocument.defaultView.HTMLTextAreaElement.prototype
          : el.ownerDocument.defaultView.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, '');
        else el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (el.isContentEditable) {
        const win = el.ownerDocument.defaultView;
        const sel = win.getSelection();
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        el.textContent = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }

    return {
      found: true,
      x: rect.cx,
      y: rect.cy,
      tag,
      type: tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '',
      isContentEditable: Boolean(el.isContentEditable),
    };
  })()`;
}

export function buildVerifyOrSetInputExpression(locator = {}, value = '') {
  const locJson = JSON.stringify(locator);
  const valJson = JSON.stringify(String(value));
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    const expected = ${valJson};
    const el = (locator.ref || locator.selector || locator.role || locator.text || locator.xpath)
      ? findElementByLocator(locator)
      : document.activeElement;
    if (!el) return { ok: false };
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      if (el.value !== expected) {
        const proto = tag === 'textarea'
          ? el.ownerDocument.defaultView.HTMLTextAreaElement.prototype
          : el.ownerDocument.defaultView.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, expected);
        else el.value = expected;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, value: el.value };
    }
    if (el.isContentEditable) {
      if ((el.innerText || '').trim() !== expected.trim()) {
        el.textContent = expected;
      }
      el.dispatchEvent(new InputEvent('input', { bubbles: true }));
      return { ok: true, value: el.innerText };
    }
    return { ok: true };
  })()`;
}

export function buildSelectExpression(locator = {}, { values, labels, indices } = {}) {
  const locJson = JSON.stringify(locator);
  const optsJson = JSON.stringify({ values, labels, indices });
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    const opts = ${optsJson};
    const el = findElementByLocator(locator);
    if (!el) return { found: false, reason: 'Select element not found' };
    if (el.tagName.toLowerCase() !== 'select') {
      return { found: false, reason: 'Matched element is <' + el.tagName.toLowerCase() + '>, expected <select>' };
    }
    const options = Array.from(el.options || []);
    const selected = [];
    const wantValues = Array.isArray(opts.values) ? new Set(opts.values.map(String)) : null;
    const wantLabels = Array.isArray(opts.labels) ? new Set(opts.labels.map((s) => String(s).trim().toLowerCase())) : null;
    const wantIndices = Array.isArray(opts.indices) ? new Set(opts.indices.map(Number)) : null;

    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      let match = false;
      if (wantValues && wantValues.has(opt.value)) match = true;
      if (wantLabels && wantLabels.has(opt.text.trim().toLowerCase())) match = true;
      if (wantIndices && wantIndices.has(i)) match = true;
      if (el.multiple) {
        opt.selected = match;
      } else if (match && selected.length === 0) {
        el.selectedIndex = i;
      }
      if (match) selected.push({ index: i, value: opt.value, label: opt.text.trim() });
    }
    if (selected.length === 0) {
      return { found: true, matched: false, reason: 'No <option> matched requested values/labels/indices' };
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { found: true, matched: true, selected, value: el.value };
  })()`;
}

export function buildScrollExpression(locator = null, { direction = 'down', amount = 600 } = {}) {
  const locJson = JSON.stringify(locator);
  const optsJson = JSON.stringify({ direction, amount });
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    const opts = ${optsJson};
    const target = locator && (locator.ref || locator.selector || locator.role || locator.text || locator.xpath)
      ? findElementByLocator(locator)
      : null;

    if (opts.direction === 'into_view') {
      if (!target) return { ok: false, reason: 'Target element not found for into_view' };
      target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      return { ok: true, rect: getElementViewportRect(target) };
    }

    const scroller = target || document.scrollingElement || document.documentElement;
    const dx = opts.direction === 'left' ? -opts.amount : opts.direction === 'right' ? opts.amount : 0;
    const dy = opts.direction === 'up' ? -opts.amount : opts.direction === 'down' ? opts.amount : 0;

    if (opts.direction === 'top') {
      scroller.scrollTop = 0;
    } else if (opts.direction === 'bottom') {
      scroller.scrollTop = scroller.scrollHeight;
    } else {
      scroller.scrollBy(dx, dy);
    }

    return {
      ok: true,
      scrollLeft: Math.round(scroller.scrollLeft),
      scrollTop: Math.round(scroller.scrollTop),
      scrollWidth: scroller.scrollWidth,
      scrollHeight: scroller.scrollHeight,
    };
  })()`;
}

export function buildHtml5DragExpression(fromLocator, toLocator) {
  const fromJson = JSON.stringify(fromLocator);
  const toJson = JSON.stringify(toLocator);
  return `(() => {
    ${SHARED_HELPERS}
    const src = findElementByLocator(${fromJson});
    const dst = findElementByLocator(${toJson});
    if (!src || !dst) return { ok: false, reason: 'Source or target element not found for HTML5 drag' };
    const dt = new DataTransfer();
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return { ok: true };
  })()`;
}

export function buildWaitSelectorExpression(selector) {
  const selJson = JSON.stringify(selector);
  return `(() => {
    ${SHARED_HELPERS}
    const matches = querySelectorShadowAware(${selJson}, document);
    if (!matches.length) return { attached: false, visible: false };
    const visible = matches.some(isElementVisible);
    return { attached: true, visible };
  })()`;
}
