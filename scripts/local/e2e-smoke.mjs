// 브라우저 스모크 테스트 (헤드리스 Chrome + DevTools 프로토콜).
//
// 확인 항목 (페이지마다):
//   - 기대 텍스트가 화면에 보이는가 (API 응답이 실제로 렌더링됐는지)
//   - 호출된 /api/* 의 HTTP 상태 (Network 이벤트)
//   - JavaScript 예외 · 콘솔 error
//   - 모바일 폭(390px)에서 가로 스크롤이 생기는가
//
// 사전 조건: npm run local:db 와 npm run local:web 이 실행 중이어야 한다.
// 외부 네트워크에는 나가지 않는다(로컬 서버 주소만 연다).
// 사용법: node scripts/local/e2e-smoke.mjs
//
// 결과 로그는 저장소 밖(~/qjsgha-local-data/e2e/)에 남긴다.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:3000';
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = Number(process.env.E2E_DEBUG_PORT) || 9333;
const OUT_DIR = path.join(os.homedir(), 'qjsgha-local-data', 'e2e');
const PROFILE = path.join(OUT_DIR, 'chrome-profile');

if (!BASE.startsWith('http://127.0.0.1:') && !BASE.startsWith('http://localhost:')) {
  console.error('[e2e] 로컬 주소만 허용합니다:', BASE);
  process.exit(1);
}

// 페이지 정의. expectText: 화면에 있어야 하는 문자열, expectApi: 호출되어야 하는 API 경로(부분 일치)
// 개발용 관리자 계정(저장소 밖 파일). 값은 출력하지 않는다.
function readDevAdmin() {
  const file = path.join(os.homedir(), 'qjsgha-local-data', 'dev-local-secrets.txt');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const pick = (k) => (text.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1]?.trim();
  return { username: pick('DEV_ADMIN_USERNAME'), password: pick('DEV_ADMIN_PASSWORD') };
}
const ADMIN = readDevAdmin();

// 사용자 동작 시나리오: 실제 DOM 이벤트로 입력·클릭한다. 반환값은 실행할 JS 문자열.
const fillLogin = (user, pass) => `
  document.getElementById('u-input').value = ${JSON.stringify(user)};
  document.getElementById('p-input').value = ${JSON.stringify(pass)};
  document.querySelector('#loginForm button[type=submit]').click();`;
const searchKaraoke = (kw) => `
  const i = document.getElementById('searchInput');
  i.value = ${JSON.stringify(kw)};
  i.dispatchEvent(new Event('input', { bubbles: true }));`;

const PAGES = [
  { id: 'home', path: '/', expectText: [], expectApi: [] },
  { id: 'concert-info', path: '/html/inf.html', expectText: ['샘플 콘서트 A', '샘플 굿즈 1', '샘플 공지입니다'], expectApi: ['/api/get-inf'] },
  { id: 'karaoke', path: '/html/ins.html', expectText: ['샘플 곡 A'], expectApi: ['/api/get-inf'] },
  { id: 'karaoke-search', path: '/html/ins.html', action: searchKaraoke('샘플 곡 B'), actionWaitMs: 1000, expectText: ['샘플 곡 B'], expectApi: [] },
  { id: 'karaoke-admin-login', path: '/html/ins-admin.html', action: fillLogin(ADMIN.username, ADMIN.password), actionWaitMs: 3000, expectText: ['샘플 대기 곡'], expectApi: ['karaoke-get-songs', 'karaoke-get-pending'] },
  { id: 'karaoke-admin-wrong-pw', path: '/html/ins-admin.html', reset: true, action: fillLogin(ADMIN.username, 'wrong-password'), actionWaitMs: 2000, expectText: ['아이디 또는 비밀번호가 올바르지 않습니다'], expectApi: ['action=login'], allowApiStatus: [401] },
  { id: 'concert-admin-wrong-pw', path: '/html/inf-admin.html', reset: true, action: fillLogin(ADMIN.username, 'wrong-password'), actionWaitMs: 2000, expectText: ['로그인'], expectApi: ['/api/inf-admin'], allowApiStatus: [401] },
  { id: 'concert-admin-login', path: '/html/inf-admin.html', action: fillLogin(ADMIN.username, ADMIN.password), actionWaitMs: 3000, expectText: ['샘플 콘서트 A'], expectApi: ['/api/inf-admin'] },
  { id: 'minigame-quiz', path: '/html/inaq.html', expectText: [], expectApi: [] },
  // 퀴즈: 난이도 버튼 → 시작 버튼을 실제 클릭하여 /api/quiz 가 문제를 렌더링하는지 확인
  { id: 'quiz-play', path: '/html/Mini_game/ina.html', action: "const pick = (attr) => [...document.querySelectorAll('[onclick]')].find((e) => e.getAttribute('onclick') === attr); pick(\"selectLevel('easy', '쉬움')\").click(); pick('runGame()').click();", actionWaitMs: 2500, expectText: ['샘플 문제 1'], expectApi: ['/api/quiz?difficulty=easy'] },
  { id: 'notice', path: '/html/inw.html', expectText: [], expectApi: [] },
  // 티켓 API 는 사용자가 버튼을 눌러야 호출된다. 여기서는 로드 오류만 본다(API 는 integration 테스트가 검증).
  { id: 'ticketing', path: '/html/Speedrun/inq.html', expectText: [], expectApi: [] },
  { id: 'admin-login', path: '/html/insa/insa.html', expectText: [], expectApi: [] },
  { id: 'karaoke-admin', path: '/html/ins-admin.html', expectText: [], expectApi: [] },
  { id: 'concert-admin', path: '/html/inf-admin.html', expectText: [], expectApi: [] },
  { id: 'side-panel', path: '/html/side.html', expectText: [], expectApi: [] },
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForJson(url, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const r = await fetch(url);
      if (r.ok) return r.json();
    } catch { /* 아직 기동 전 */ }
    await sleep(500);
  }
  throw new Error(`DevTools 응답 없음: ${url}`);
}

function launchChrome() {
  fs.mkdirSync(PROFILE, { recursive: true });
  const child = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--disable-background-networking', '--disable-sync',
    '--window-size=1280,900',
    'about:blank',
  ], { stdio: 'ignore', detached: false });
  return child;
}

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
  }

  open() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        } else if (msg.method) {
          for (const l of this.listeners) l(msg);
        }
      };
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  on(fn) {
    this.listeners.push(fn);
  }

  close() {
    try { this.ws.close(); } catch { /* 무시 */ }
  }
}

async function runPage(cdp, page, viewport) {
  const result = { id: page.id, path: page.path, status: 'PASS', problems: [], apis: [], textFound: {}, overflowX: false };
  const apiStatus = new Map();
  const errors = [];

  const handler = (msg) => {
    if (msg.method === 'Network.responseReceived') {
      const { url, status } = msg.params.response;
      if (url.includes('/api/')) apiStatus.set(url.replace(BASE, ''), status);
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push('JS 예외: ' + (msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || '?').split('\n')[0]);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push('console.error: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
    }
    // 시나리오가 허용한 HTTP 상태(예: 잘못된 비밀번호의 401)는 콘솔 오류로 치지 않는다.
    const expectedStatus = (page.allowApiStatus || []).some((c) => String(msg.params.entry?.text || '').includes(`status of ${c}`));
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error' && !expectedStatus && !/favicon/.test(msg.params.entry.url || '')) {
      errors.push('로그 error: ' + msg.params.entry.text.slice(0, 200) + ' ' + (msg.params.entry.url || ''));
    }
  };
  cdp.on(handler);

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.mobile });
  await cdp.send('Network.clearBrowserCache').catch(() => {});
  const loaded = new Promise((resolve) => {
    const h = (msg) => {
      if (msg.method === 'Page.loadEventFired') {
        cdp.listeners = cdp.listeners.filter((x) => x !== h);
        resolve();
      }
    };
    cdp.on(h);
  });
  if (page.reset) {
    await cdp.send('Runtime.evaluate', { expression: 'sessionStorage.clear(); localStorage.clear();' }).catch(() => {});
  }
  await cdp.send('Page.navigate', { url: BASE + page.path });
  await Promise.race([loaded, sleep(15000)]);
  await sleep(2500); // 비동기 fetch 와 렌더링 대기
  if (page.action) {
    const act = await cdp.send('Runtime.evaluate', { expression: page.action, awaitPromise: false, returnByValue: true });
    if (act.exceptionDetails) {
      const msg = (act.exceptionDetails.exception?.description || act.exceptionDetails.text || '?').split(String.fromCharCode(10))[0];
      result.problems.push('시나리오 실행 오류: ' + msg);
    }
    await sleep(page.actionWaitMs || 1500);
  }

  const evalText = async (expr) => (await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true })).result.value;
  const bodyText = (await evalText('document.body ? document.body.innerText : ""')) || '';
  for (const t of page.expectText) {
    result.textFound[t] = bodyText.includes(t);
    if (!bodyText.includes(t)) result.problems.push(`화면에 없음: "${t}"`);
  }
  for (const api of page.expectApi) {
    const hit = [...apiStatus.entries()].find(([u]) => u.includes(api));
    if (!hit) result.problems.push(`API 호출 안 됨: ${api}`);
    else if (hit[1] >= 400 && !(page.allowApiStatus || []).includes(hit[1])) result.problems.push(`API 실패: ${hit[0]} → ${hit[1]}`);
  }
  result.apis = [...apiStatus.entries()].map(([u, s]) => `${u} ${s}`);
  result.overflowX = Boolean(await evalText('document.documentElement.scrollWidth > window.innerWidth + 1'));
  if (viewport.mobile && result.overflowX) result.problems.push('모바일 폭에서 가로 스크롤 발생');
  // Vercel 전용 분석 스크립트는 로컬에 없는 것이 정상이므로 오류 목록에서 제외한다(실제 404 로 기록은 남김).
  const ignored = errors.filter((e) => e.includes('/_vercel/insights/'));
  result.ignoredVercelOnly = ignored.length;
  for (const e of errors) if (!e.includes('/_vercel/insights/')) result.problems.push(e);
  result.errorCount = errors.length;
  result.bodyChars = bodyText.length;
  result.bodySample = bodyText.slice(0, 200).replace(/s+/g, ' ');
  result.adminVisible = await evalText("(() => { const e = document.getElementById('admin-section'); return e ? getComputedStyle(e).display : '(none)'; })()");
  if (result.problems.length) result.status = 'FAIL';

  cdp.listeners = cdp.listeners.filter((x) => x !== handler);
  return result;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const chrome = launchChrome();
  let cdp;
  const results = [];
  try {
    const targets = await waitForJson(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
    const pageTarget = targets.find((t) => t.type === 'page');
    cdp = new Cdp(pageTarget.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Log.enable');

    for (const viewport of [
      { name: 'desktop', width: 1280, height: 900, mobile: false },
      { name: 'mobile', width: 390, height: 844, mobile: true },
    ]) {
      for (const page of PAGES) {
        const r = await runPage(cdp, page, viewport);
        results.push({ ...r, viewport: viewport.name });
        console.log(`[e2e] ${r.status.padEnd(4)} ${viewport.name.padEnd(7)} ${page.id.padEnd(15)} ${r.problems.length ? r.problems.join(' | ') : ''}`);
      }
    }
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill(); } catch { /* 무시 */ }
    await sleep(1000);
  }

  const out = path.join(OUT_DIR, `e2e-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(out, JSON.stringify({ base: BASE, results }, null, 2));
  const fail = results.filter((r) => r.status !== 'PASS').length;
  console.log(`[e2e] 총 ${results.length}건, FAIL ${fail}건. 로그: ${out}`);
  process.exit(fail ? 1 : 0);
}

main().catch((error) => {
  console.error('[e2e] 실패:', error.message);
  process.exit(2);
});
