// E2E 공용 라이브러리: 헤드리스 Chrome + DevTools 프로토콜(CDP).
//
// 원칙
//  - 클릭은 실제 마우스 좌표로 보낸다. 클릭 지점의 최상단 요소가 대상인지 확인해 겹침 버그를 잡는다.
//  - alert/confirm 은 기록하고 응답한다. 기록된 문구로 검증한다.
//  - JavaScript 예외와 콘솔 error 는 실패로 기록한다(조용히 넘어가지 않는다).
//  - 쓰기 결과는 화면 문구만 믿지 않고 DB 에서 다시 확인한다(e2e DB 전용 연결).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const pg = require('pg');

export const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
export const E2E_DB = 'qjsgha_e2e';
export const E2E_PORT = 54330;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function devPassword() {
  return fs.readFileSync(path.join(os.homedir(), 'qjsgha-local-data', 'dev-db.password'), 'utf8').trim();
}

// E2E 전용 DB 연결 문자열. 다른 DB 이름이면 거부한다.
export function e2eDbUrl() {
  return `postgres://postgres:${encodeURIComponent(devPassword())}@127.0.0.1:${E2E_PORT}/${E2E_DB}`;
}

export async function withE2eDb(fn) {
  const client = new pg.Client({ connectionString: e2eDbUrl(), ssl: false });
  await client.connect();
  try {
    const { rows } = await client.query('SELECT current_database() AS db');
    if (rows[0].db !== E2E_DB) throw new Error(`E2E DB 가 아닙니다: ${rows[0].db}`);
    return await fn(client);
  } finally {
    await client.end();
  }
}

export function launchChrome(port, profileDir) {
  fs.mkdirSync(profileDir, { recursive: true });
  return spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--disable-background-networking', '--disable-sync',
    '--window-size=1280,900', 'about:blank',
  ], { stdio: 'ignore' });
}

export async function waitForJson(url, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const r = await fetch(url);
      if (r.ok) return r.json();
    } catch { /* 아직 기동 전 */ }
    await sleep(500);
  }
  throw new Error(`DevTools 응답 없음: ${url}`);
}

export class Browser {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.dialogs = [];
    this.errors = [];
    this.listeners = [];
  }

  open() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
      this.ws.onmessage = (ev) => this.#onMessage(JSON.parse(ev.data));
    });
  }

  #onMessage(msg) {
    if (msg.id && this.pending.has(msg.id)) {
      const { resolve, reject } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
      return;
    }
    if (msg.method === 'Page.javascriptDialogOpening') {
      // 대화상자는 기록만 하고 수락한다. 응답하지 않으면 페이지가 멈춘다.
      this.dialogs.push({ type: msg.params.type, message: msg.params.message });
      this.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      this.errors.push('JS 예외: ' + String(d?.exception?.description || d?.text || '?').split('\n')[0]);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      this.errors.push('console.error: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      const text = msg.params.entry.text || '';
      // 시나리오가 기대한 HTTP 오류(예: 잘못된 비밀번호 401)는 Browser.expectStatus 로 허용한다.
      if (!this.allowedStatuses.some((c) => text.includes(`status of ${c}`))) {
        this.errors.push('로그 error: ' + text.slice(0, 200) + ' ' + (msg.params.entry.url || ''));
      }
    }
    for (const l of this.listeners) l(msg);
  }

  allowedStatuses = [];

  // 응답이 없으면 시간 초과로 실패시킨다(멈춘 상태를 조용히 기다리지 않는다).
  send(method, params = {}, timeoutMs = 15000) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 응답 시간 초과: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
    });
  }

  async enable() {
    for (const d of ['Page', 'Runtime', 'Log']) await this.send(`${d}.enable`);
  }

  async viewport(width, height, mobile) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  }

  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error('evaluate 실패: ' + String(r.exceptionDetails.exception?.description || r.exceptionDetails.text).split('\n')[0]);
    }
    return r.result.value;
  }

  async goto(urlPath) {
    const loaded = new Promise((resolve) => {
      const h = (m) => {
        if (m.method === 'Page.loadEventFired') {
          this.listeners = this.listeners.filter((x) => x !== h);
          resolve();
        }
      };
      this.listeners.push(h);
    });
    await this.send('Page.navigate', { url: this.base + urlPath });
    await Promise.race([loaded, sleep(15000)]);
    await this.waitFor('document.readyState === "complete"', 10000);
  }

  async reload() {
    const loaded = new Promise((resolve) => {
      const h = (m) => {
        if (m.method === 'Page.loadEventFired') {
          this.listeners = this.listeners.filter((x) => x !== h);
          resolve();
        }
      };
      this.listeners.push(h);
    });
    await this.send('Page.reload');
    await Promise.race([loaded, sleep(15000)]);
    await this.waitFor('document.readyState === "complete"', 10000);
  }

  async waitFor(expression, timeoutMs = 8000) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      if (await this.evaluate(`!!(${expression})`)) return true;
      if (Date.now() > end) throw new Error(`대기 시간 초과: ${expression.slice(0, 80)}`);
      await sleep(150);
    }
  }

  // 요소의 중심 좌표. 보이지 않거나 없으면 예외.
  async #center(selector) {
    const info = await this.evaluate(`(() => {
      // 같은 선택자가 여러 개면(예: 데스크톱·모바일 버튼) 화면에 보이는 첫 요소를 고른다.
      const all = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const el = all.find((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden'; }) || all[0];
      if (!el) return { found: false };
      // 부드러운 스크롤 중 좌표를 재면 클릭 시점에 어긋난다. 즉시 스크롤한 뒤 같은 동기 구간에서 측정한다.
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const top = document.elementFromPoint(x, y);
      const hit = !!top && (top === el || el.contains(top));
      const visible = r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
      return { found: true, x, y, hit, visible, disabled: !!el.disabled };
    })()`);
    if (!info.found) throw new Error(`요소 없음: ${selector}`);
    if (!info.visible) throw new Error(`보이지 않는 요소: ${selector}`);
    return info;
  }

  // 실제 마우스 클릭. 최상단 요소가 대상이 아니면 실패(겹침 검출).
  // 헤더·푸터는 loadHeaderFooter.js 가 비동기로 주입하므로 로드 직후 레이아웃이 밀린다.
  // 좌표가 연속 두 번 같을 때까지 기다린 뒤 클릭한다(사용자가 안정된 화면을 누르는 것과 같다).
  async #stableCenter(selector) {
    let prev = await this.#center(selector);
    for (let i = 0; i < 20; i += 1) {
      await sleep(120);
      const next = await this.#center(selector);
      if (Math.abs(next.x - prev.x) < 0.5 && Math.abs(next.y - prev.y) < 0.5) return next;
      prev = next;
    }
    return prev;
  }

  async click(selector, { allowCovered = false } = {}) {
    const c = await this.#stableCenter(selector);
    if (!c.hit && !allowCovered) throw new Error(`클릭 지점이 다른 요소에 가려짐: ${selector}`);
    if (c.disabled) throw new Error(`비활성 요소 클릭 시도: ${selector}`);
    // 실제 사용자와 같은 순서: 커서 이동 → 누름 → 짧은 간격 → 뗌.
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    await sleep(40);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: 1 });
  }

  // 기존 값을 지우고 실제 텍스트 입력(IME 없이 insertText).
  async type(selector, text) {
    await this.click(selector);
    await this.send('Input.insertText', { text });
  }

  async setValue(selector, text) {
    await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('요소 없음'); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  }

  async pressEnter() {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  }

  text() {
    return this.evaluate('document.body ? document.body.innerText : ""');
  }

  async hasHorizontalOverflow() {
    return this.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1');
  }

  takeDialogs() {
    const d = this.dialogs;
    this.dialogs = [];
    return d;
  }

  takeErrors() {
    const e = this.errors;
    this.errors = [];
    return e;
  }

  close() {
    try { this.ws.close(); } catch { /* 무시 */ }
  }
}

export async function connectBrowser(port, profileDir, base) {
  const proc = launchChrome(port, profileDir);
  const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`);
  const page = targets.find((t) => t.type === 'page');
  const b = new Browser(page.webSocketDebuggerUrl);
  b.base = base;
  await b.open();
  await b.enable();
  return { browser: b, proc };
}
