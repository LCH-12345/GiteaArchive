// Shared helpers for the manual screenshot scripts.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function q(sel) {
  return `document.querySelector(${JSON.stringify(sel)})`;
}

export async function click(cdp, sel) {
  const ok = await cdp.eval(`(() => { const el = ${q(sel)}; if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error(`click target missing: ${sel}`);
}

export async function setVal(cdp, sel, value) {
  const ok = await cdp.eval(`(() => {
    const el = ${q(sel)};
    if (!el) return false;
    el.focus();
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
    return true;
  })()`);
  if (!ok) throw new Error(`value target missing: ${sel}`);
}

export async function setChecked(cdp, sel, on) {
  await cdp.eval(`(() => { const el = ${q(sel)}; if (!el) return; el.checked = ${on ? 'true' : 'false'}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
}

export async function waitFor(cdp, expr, { timeout = 20000, label = expr } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const v = await cdp.eval(`(() => { try { return !!( ${expr} ); } catch (e) { return false; } })()`);
    if (v) return true;
    await cdp.sleep(250);
  }
  throw new Error(`waitFor timeout: ${label}`);
}

export async function shot(cdp, dir, name) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.png`);
  await cdp.screenshot(file);
  return file;
}

export async function text(cdp, sel) {
  return cdp.eval(`(() => { const el = ${q(sel)}; return el ? el.innerText : null; })()`);
}

// Full-page height, for scrollable screens.
export async function pageMetrics(cdp) {
  return cdp.eval(`({ w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight })`);
}
