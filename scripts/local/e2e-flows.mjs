// 사용자 흐름 E2E (퀴즈 · 티켓 연습 · 관리자 · 가사 모바일).
//
// 사전 조건: E2E 전용 웹 서버가 127.0.0.1:3100 에서 qjsgha_e2e DB 를 바라보며 실행 중이어야 한다.
//   (npm run local:e2e-web). 개발 DB(qjsgha_dev)에는 쓰지 않는다.
// 사용법: node scripts/local/e2e-flows.mjs
//
// 결과: 시나리오별 PASS / FAIL 과 근거(문구, DB 값, 오류)를 출력하고 JSON 으로 저장한다.
//       저장 위치: ~/qjsgha-local-data/e2e/flows-*.json (저장소 밖)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Browser, connectBrowser, withE2eDb, sleep } from './e2e-lib.mjs';
import { resetFixtures, QUIZ, E2E_ADMIN } from './e2e-fixtures.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:3100';
const OUT_DIR = path.join(os.homedir(), 'qjsgha-local-data', 'e2e');
const PROFILE = path.join(OUT_DIR, 'chrome-flows-profile');
const PORT = 9444;

if (!BASE.startsWith('http://127.0.0.1:')) {
  console.error('[flows] 로컬 주소만 허용합니다:', BASE);
  process.exit(1);
}

const VIEWPORTS = {
  desktop: { width: 1280, height: 900, mobile: false },
  mobile: { width: 390, height: 844, mobile: true },
};

const results = [];
let browser;
let proc;
let currentViewport = 'desktop';

function expect(cond, msg) {
  if (!cond) throw new Error(`검증 실패: ${msg}`);
}

// 응답 뒤에 뜨는 대화상자를 기다렸다가 문구로 확인하고 소비한다.
async function waitDialog(fragment, timeout = 6000) {
  const end = Date.now() + timeout;
  for (;;) {
    const i = browser.dialogs.findIndex((d) => String(d.message).includes(fragment));
    if (i >= 0) return browser.dialogs.splice(i, 1)[0];
    if (Date.now() > end) {
      throw new Error(`대화상자에 "${fragment}" 가 없음. 실제: ${JSON.stringify(browser.dialogs.map((d) => d.message))}`);
    }
    await sleep(100);
  }
}

async function freshPage(viewport) {
  await browser.viewport(VIEWPORTS[viewport].width, VIEWPORTS[viewport].height, VIEWPORTS[viewport].mobile);
  await browser.goto('/html/inf.html');
  await browser.evaluate('sessionStorage.clear(); localStorage.clear(); true');
}

async function scenario(id, viewport, fn, { allowStatus = [] } = {}) {
  const started = Date.now();
  currentViewport = viewport;
  let status = 'PASS';
  let message = '';
  try {
    await withE2eDb((c) => resetFixtures(c));
    browser.allowedStatuses = allowStatus;
    browser.takeDialogs();
    browser.takeErrors();
    await freshPage(viewport);
    await fn(viewport);
    const overflow = await browser.hasHorizontalOverflow();
    if (viewport === 'mobile') {
      expect(!overflow, '모바일에서 가로 스크롤 발생');
      // 브라우저가 내용 폭에 맞춰 레이아웃 폭을 넓히면 scrollWidth 검사가 놓친다. 레이아웃 폭을 직접 확인한다.
      const layoutWidth = await browser.evaluate('window.innerWidth');
      expect(layoutWidth <= VIEWPORTS.mobile.width + 1, `레이아웃 폭이 장치 폭(${VIEWPORTS.mobile.width}px)을 넘음: ${layoutWidth}px`);
    }
    const errors = browser.takeErrors();
    expect(errors.length === 0, `예상하지 못한 오류: ${errors.join(' | ')}`);
  } catch (error) {
    status = 'FAIL';
    message = error.message;
  } finally {
    browser.allowedStatuses = [];
  }
  results.push({ id, viewport, status, message, ms: Date.now() - started });
  console.log(`[flows] ${status.padEnd(4)} ${viewport.padEnd(7)} ${id}${message ? '  ← ' + message : ''}`);
}

// ─────────────────────────────────────────────────────────────
// 퀴즈
const LEVEL_LABEL = { easy: '쉬움', medium: '보통' };

async function startQuiz(level) {
  await browser.goto('/html/Mini_game/ina.html');
  const menuOpen = await browser.evaluate('getComputedStyle(document.getElementById("difficultyMenu")).display !== "none"');
  if (!menuOpen) await browser.click('#selectedText');
  await browser.waitFor('getComputedStyle(document.getElementById("difficultyMenu")).display !== "none"');
  await browser.click(`[onclick="selectLevel('${level}', '${LEVEL_LABEL[level]}')"]`);
  await browser.click('[onclick="runGame()"]');
  await browser.waitFor('document.getElementById("quizContainer").style.display === "block"');
}

function answerOf(questionText) {
  for (const items of Object.values(QUIZ)) {
    const hit = items.find((q) => q.text === questionText);
    if (hit) return hit.answer;
  }
  throw new Error(`알 수 없는 문제: ${questionText}`);
}

// 현재 문제에 정답 또는 오답을 실제로 입력하고 제출한다. 결과 문구를 돌려준다.
async function answerCurrent(correct) {
  const q = await browser.evaluate('document.getElementById("questionDisplay").innerText');
  const value = correct ? answerOf(q) : 'zzz-wrong-answer';
  await browser.type('#answerInput', value);
  await browser.click('#checkBtn');
  await browser.waitFor('document.getElementById("resultMessage").innerText.length > 0');
  return browser.evaluate('document.getElementById("resultMessage").innerText');
}

async function nextQuestion() {
  await browser.click('#nextBtn');
}

// 쉬움 3문제를 진행한다. correctCount 개만 맞힌다. 마지막 화면(닉네임 입력)까지 간다.
async function playEasy(correctCount) {
  await startQuiz('easy');
  for (let i = 0; i < QUIZ.easy.length; i += 1) {
    const msg = await answerCurrent(i < correctCount);
    expect(msg.includes(i < correctCount ? '정답입니다' : '틀렸습니다'), `${i + 1}번 결과 문구 불일치: ${msg}`);
    await nextQuestion();
  }
  await browser.waitFor('document.getElementById("rankNickname") !== null');
  const summary = await browser.evaluate('document.getElementById("quizContainer").innerText');
  expect(summary.includes(`총 ${QUIZ.easy.length}문제 중 ${correctCount}문제`), `결과 요약 불일치: ${summary.slice(0, 120)}`);
}

async function saveQuizScore(nickname) {
  await browser.type('#rankNickname', nickname);
  await browser.click('[onclick="saveRanking()"]');
}

async function dbQuizRows(name) {
  return withE2eDb((c) => c.query(
    `SELECT r.name, r.score, d.db_value FROM quiz_ranking r JOIN difficulty d ON r.difficulty_id = d.id WHERE r.name = $1 ORDER BY r.id`, [name]
  ).then((r) => r.rows));
}

async function quizSuite(viewport) {
  // Q1: 난이도 미선택 시 안내
  await scenario('quiz: 난이도 미선택 시 시작 거부 안내', viewport, async () => {
    await browser.goto('/html/Mini_game/ina.html');
    await browser.click('[onclick="runGame()"]');
    await sleep(300);
    await waitDialog('난이도를 먼저 선택');
    const quizVisible = await browser.evaluate('document.getElementById("quizContainer").style.display');
    expect(quizVisible !== 'block', '난이도 없이 퀴즈가 시작됨');
  });

  // Q2: 정답·오답·점수·결과·랭킹 저장(DB 확인)
  await scenario('quiz: 정답·오답 진행, 결과 요약, 랭킹 저장', viewport, async () => {
    await playEasy(2);
    await saveQuizScore('e2e-quiz');
    await waitDialog('랭킹 등록 완료');
    await browser.waitFor('document.readyState === "complete"');
    const rows = await dbQuizRows('e2e-quiz');
    expect(rows.length === 1 && rows[0].score === 2 && rows[0].db_value === 'easy', `DB 값 불일치: ${JSON.stringify(rows)}`);
  });

  // Q3: 재도전 — 낮은 점수는 유지, 높은 점수는 경신
  await scenario('quiz: 재도전 시 낮은 점수 유지, 높은 점수 경신', viewport, async () => {
    await withE2eDb((c) => c.query(
      `INSERT INTO quiz_ranking (name, score, difficulty_id, created_at) VALUES ('e2e-rank', 2, 1, NOW())`
    ));
    await playEasy(1);
    await saveQuizScore('e2e-rank');
    await waitDialog('기존 점수가 더 높습니다');
    expect((await dbQuizRows('e2e-rank'))[0].score === 2, '낮은 점수가 덮어써짐');

    await playEasy(3);
    await saveQuizScore('e2e-rank');
    await waitDialog('최고 기록 경신');
    expect((await dbQuizRows('e2e-rank'))[0].score === 3, '높은 점수가 반영되지 않음');
  });

  // Q4: 더블클릭 중복 등록 — 행이 두 개가 되면 실패로 기록한다(실제 결함 검출)
  await scenario('quiz: 등록 버튼 빠른 중복 클릭 시 중복 행 없음', viewport, async () => {
    await playEasy(1);
    await browser.type('#rankNickname', 'e2e-dup');
    await browser.click('[onclick="saveRanking()"]');
    await browser.click('[onclick="saveRanking()"]', { allowCovered: true }).catch(() => {});
    await sleep(2500);
    const rows = await dbQuizRows('e2e-dup');
    expect(rows.length <= 1, `같은 이름 행이 ${rows.length}개 생성됨(중복 제출)`);
  });

  // Q5: 제한 시간 초과 (보통 = time_limit 2초)
  await scenario('quiz: 제한 시간 초과 시 오답 처리와 정답 공개', viewport, async () => {
    await startQuiz('medium');
    await browser.waitFor('document.getElementById("resultMessage").innerText.includes("시간 초과")', 7000);
    const msg = await browser.evaluate('document.getElementById("resultMessage").innerText');
    expect(msg.includes(QUIZ.medium[0].answer), `정답 공개 문구 없음: ${msg}`);
    const disabled = await browser.evaluate('document.getElementById("answerInput").disabled');
    expect(disabled === true, '시간 초과 후 입력이 잠기지 않음');
    await browser.waitFor('document.getElementById("nextBtn").style.display === "inline-block"');
  });

  // Q6: 빈 답 제출은 무시
  await scenario('quiz: 빈 답 제출은 아무 동작도 하지 않음', viewport, async () => {
    await startQuiz('easy');
    await browser.click('#checkBtn');
    await sleep(400);
    const msg = await browser.evaluate('document.getElementById("resultMessage").innerText');
    expect(msg === '', `빈 답에 결과 문구가 표시됨: ${msg}`);
    const btn = await browser.evaluate('document.getElementById("checkBtn").style.display');
    expect(btn !== 'none', '빈 답 후 확인 버튼이 사라짐');
  });

  // Q7: 새로고침 후 랭킹 일관성
  await scenario('quiz: 새로고침 후 퀴즈 초기화, 랭킹은 DB 와 일치', viewport, async () => {
    await withE2eDb((c) => c.query(`INSERT INTO quiz_ranking (name, score, difficulty_id, created_at) VALUES ('e2e-seed', 1, 1, NOW())`));
    await startQuiz('easy');
    await browser.reload();
    await browser.waitFor('document.getElementById("introArea") !== null');
    const quizVisible = await browser.evaluate('document.getElementById("quizContainer").style.display');
    expect(quizVisible !== 'block', '새로고침 후에도 퀴즈 화면이 남아 있음');
    await browser.waitFor('document.body.innerText.includes("e*e-seed")', 8000);
  });
}

// ─────────────────────────────────────────────────────────────
// 티켓 연습 (여러 페이지 흐름)
async function reachOrderForm(nickname) {
  await browser.goto('/html/Speedrun/inqa.html');
  await browser.type('#nicknameInput', nickname);
  await browser.click('#startButton');
  await browser.waitFor('location.pathname.includes("inq-main1")');
  await browser.waitFor('document.getElementById("productGrid").style.visibility === "visible"', 9000);
  await browser.click('[onclick="goToProduct()"]');
  await browser.waitFor('location.pathname.includes("inq-main2")');
  await sleep(1200); // 연습 타이머가 0보다 커지도록 잠시 둔다
  if (currentViewport === 'mobile') {
    // 모바일: 접힌 하단 바의 BUY NOW 는 패널을 펼치는 토글이다. 펼친 뒤 구매 버튼이 보인다.
    await browser.click('#msBuynowOnly .btn-buy');
    await browser.waitFor('getComputedStyle(document.getElementById("msExpanded")).display !== "none"');
  }
  await browser.click('[onclick="buyNow()"]');
  await browser.waitFor('location.pathname.includes("inqb")');
}

async function ticketingSuite(viewport) {
  // T1: 닉네임 길이 검증
  await scenario('티켓: 닉네임 길이(2~10자) 검증과 시작 버튼 상태', viewport, async () => {
    await browser.goto('/html/Speedrun/inqa.html');
    const disabledAtStart = await browser.evaluate('document.getElementById("startButton").disabled');
    expect(disabledAtStart === true, '빈 닉네임에서 시작 버튼이 활성화됨');
    await browser.type('#nicknameInput', '가');
    expect(await browser.evaluate('document.getElementById("startButton").disabled') === true, '1자 닉네임 허용됨');
    await browser.setValue('#nicknameInput', '가나다라마바사아자차카');
    expect(await browser.evaluate('document.getElementById("startButton").disabled') === true, '11자 닉네임 허용됨');
    await browser.setValue('#nicknameInput', 'e2e-tk');
    expect(await browser.evaluate('document.getElementById("startButton").disabled') === false, '정상 닉네임인데 시작 버튼이 비활성');
  });

  // T2: 전체 흐름: 시작 → 상품 → 주문 → 결제 → 기록 저장 → 리더보드
  await scenario('티켓: 연습 시작부터 기록 저장과 리더보드까지', viewport, async () => {
    await reachOrderForm('e2e-tk');
    const created = await withE2eDb((c) => c.query("SELECT name, stopwatch FROM ticketing_practice WHERE name = 'e2e-tk'"));
    expect(created.rows.length === 1, '연습 시작 시 기록이 생성되지 않음');

    await browser.evaluate(`(() => {
      const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
      set('shipName', 'E2E 수령인'); set('zipCode', '12345'); set('addr1', 'E2E 주소 1'); set('addr2', '101호');
      set('shipPhoneMid', '1234'); set('shipPhoneLast', '5678');
      const pre = document.getElementById('shipPhonePrefix'); pre.selectedIndex = 1; pre.dispatchEvent(new Event('change', { bubbles: true }));
      const radio = document.querySelector('input[name="payMethod"]'); radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await browser.click('[onclick="submitOrder()"]');
    await browser.waitFor('location.pathname.includes("inqc")');

    const bank = await browser.evaluate(`(() => { const s = document.getElementById('bankAccount'); s.selectedIndex = Math.max(0, [...s.options].findIndex(o => o.value)); return s.value; })()`);
    expect(bank, '입금 계좌 선택지가 없음');
    await browser.click('[onclick="confirmPayment()"]');
    await browser.waitFor('location.pathname.includes("inq-Termination")');
    await browser.waitFor('document.getElementById("resultTime").innerText.length > 0');
    await browser.waitFor('document.getElementById("rankingContent").innerText.includes("e****k")', 10000);

    const row = await withE2eDb((c) => c.query("SELECT stopwatch FROM ticketing_practice WHERE name = 'e2e-tk'"));
    expect(row.rows.length === 1 && Number(row.rows[0].stopwatch) > 0, `기록이 갱신되지 않음: ${JSON.stringify(row.rows)}`);
  });

  // T3: 주문서 필수값 누락
  await scenario('티켓: 주문서 필수값 누락 시 진행 차단', viewport, async () => {
    await reachOrderForm('e2e-req');
    await browser.click('[onclick="submitOrder()"]');
    await sleep(300);
    await waitDialog('이름을 입력해주세요');
    expect(!(await browser.evaluate('location.pathname.includes("inqc")')), '필수값 없이 다음 단계로 이동함');
  });

  // T4: 새로고침 — 저장된 기록이 바뀌지 않는다
  await scenario('티켓: 결과 화면 새로고침 시 기록 보존', viewport, async () => {
    await reachOrderForm('e2e-rf');
    await browser.evaluate(`(() => { const s = JSON.parse(sessionStorage.getItem('ticketingPracticeSession')); s.stopwatch = 5555; sessionStorage.setItem('ticketingPracticeSession', JSON.stringify(s)); })()`);
    await browser.goto('/html/Speedrun/inq-Termination.html');
    await browser.waitFor('document.getElementById("savingMsg").style.display !== "none" || document.getElementById("resultTime").innerText.length > 0', 8000);
    await sleep(800);
    const before = await withE2eDb((c) => c.query("SELECT stopwatch FROM ticketing_practice WHERE name = 'e2e-rf'"));
    await browser.reload();
    await sleep(800);
    const after = await withE2eDb((c) => c.query("SELECT stopwatch FROM ticketing_practice WHERE name = 'e2e-rf'"));
    expect(before.rows[0].stopwatch === after.rows[0].stopwatch, `새로고침 후 기록이 바뀜: ${before.rows[0].stopwatch} → ${after.rows[0].stopwatch}`);
  });
}

// ─────────────────────────────────────────────────────────────
// 관리자
async function loginAdmin(page, username, password) {
  await browser.goto(page);
  await browser.type('#u-input', username);
  await browser.type('#p-input', password);
  await browser.click('#loginForm button[type="submit"]');
}

async function adminSuite(viewport) {
  // A1: 잘못된 비밀번호
  await scenario('관리자: 잘못된 비밀번호 거부', viewport, async () => {
    await loginAdmin('/html/ins-admin.html', E2E_ADMIN.username, 'wrong-password');
    await browser.waitFor('document.getElementById("login-error").innerText.length > 0');
    const msg = await browser.evaluate('document.getElementById("login-error").innerText');
    expect(msg.includes('아이디 또는 비밀번호'), `오류 문구 불일치: ${msg}`);
    expect(await browser.evaluate('document.getElementById("admin-section").style.display !== "block"'), '잘못된 로그인인데 관리 화면이 열림');
  }, { allowStatus: [401] });

  // A2: 미인증 접근
  await scenario('관리자: 미인증 상태에서 관리 화면과 API 접근 차단', viewport, async () => {
    await browser.goto('/html/ins-admin.html');
    await sleep(300);
    expect(await browser.evaluate('document.getElementById("admin-section").style.display !== "block"'), '미인증인데 관리 화면 표시');
    const status = await browser.evaluate('fetch("/api/admin?action=karaoke-get-songs").then(r => r.status)');
    expect(status === 401, `미인증 API 응답 ${status}`);
  }, { allowStatus: [401] });

  // A3: 정상 로그인, 새로고침 후 세션 유지, 로그아웃
  await scenario('관리자: 로그인 → 새로고침 세션 유지 → 로그아웃', viewport, async () => {
    await loginAdmin('/html/ins-admin.html', E2E_ADMIN.username, E2E_ADMIN.password);
    await browser.waitFor('document.getElementById("admin-section").style.display === "block"', 8000);
    await browser.reload();
    await browser.waitFor('document.getElementById("admin-section").style.display === "block"', 8000);
    await browser.click('#logoutBtn');
    await browser.waitFor('document.getElementById("login-section").style.display !== "none"', 5000);
    const stored = await browser.evaluate('sessionStorage.length');
    expect(stored === 0, `로그아웃 후에도 세션 값이 남음: ${stored}`);
  });

  // A4: 노래방 대기 승인 → 노래방 번호 생성
  await scenario('관리자: 노래방 대기 요청 승인 시 곡 생성과 대기 삭제', viewport, async () => {
    await loginAdmin('/html/ins-admin.html', E2E_ADMIN.username, E2E_ADMIN.password);
    await browser.waitFor('document.body.innerText.includes("E2E 대기곡")', 8000);
    await browser.click('[data-act="approve"][data-id]');
    await sleep(1200);
    const song = await withE2eDb((c) => c.query("SELECT song_title, number1 FROM karaoke_number WHERE song_title = 'E2E 대기곡'"));
    expect(song.rows.length === 1 && song.rows[0].number1 === 'E2E-900', `승인 결과 곡 불일치: ${JSON.stringify(song.rows)}`);
    const pending = await withE2eDb((c) => c.query("SELECT count(*)::int n FROM pending_karaoke WHERE track_title = 'E2E 대기곡'"));
    expect(pending.rows[0].n === 0, '승인 후에도 대기 항목이 남음');
  });

  // A5: 노래방 곡 추가 → 수정 → 삭제
  await scenario('관리자: 노래방 곡 추가·수정·삭제', viewport, async () => {
    await loginAdmin('/html/ins-admin.html', E2E_ADMIN.username, E2E_ADMIN.password);
    await browser.waitFor('document.getElementById("admin-section").style.display === "block"', 8000);
    await browser.click('[data-tab="songs"]');
    await browser.click('#add-song-btn');
    await browser.waitFor('document.getElementById("modal").style.display === "block"');
    await browser.type('#f-title', 'E2E 신규곡');
    await browser.type('#f-num1', 'E2E-200');
    await browser.click('#modal-save');
    await sleep(900);
    let row = await withE2eDb((c) => c.query("SELECT id, number1 FROM karaoke_number WHERE song_title = 'E2E 신규곡'"));
    expect(row.rows.length === 1 && row.rows[0].number1 === 'E2E-200', `추가 실패: ${JSON.stringify(row.rows)}`);
    const id = row.rows[0].id;

    await browser.click(`.edit-btn[data-id="${id}"]`);
    await browser.waitFor('document.getElementById("modal").style.display === "block"');
    await browser.setValue('#f-title', 'E2E 신규곡 수정');
    await browser.click('#modal-save');
    await sleep(900);
    row = await withE2eDb((c) => c.query('SELECT song_title FROM karaoke_number WHERE id = $1', [id]));
    expect(row.rows[0].song_title === 'E2E 신규곡 수정', `수정 실패: ${row.rows[0].song_title}`);

    await browser.click(`.delete-btn[data-id="${id}"]`);
    await waitDialog('삭제');
    await sleep(900);
    row = await withE2eDb((c) => c.query('SELECT count(*)::int n FROM karaoke_number WHERE id = $1', [id]));
    expect(row.rows[0].n === 0, '삭제 후에도 곡이 남음');
  });

  // A6: 노래방 대기 기각
  await scenario('관리자: 노래방 대기 요청 기각 (확인 후 삭제)', viewport, async () => {
    await withE2eDb((c) => c.query(`INSERT INTO pending_karaoke (track_title, tj_title, tj_number, nat_type, is_cover) VALUES ('E2E 기각곡', 'x', 'E2E-901', 1, false)`));
    await loginAdmin('/html/ins-admin.html', E2E_ADMIN.username, E2E_ADMIN.password);
    await browser.waitFor('document.body.innerText.includes("E2E 기각곡")', 8000);
    const rejectId = await browser.evaluate(`(() => { const row = [...document.querySelectorAll('tr')].find(tr => tr.innerText.includes('E2E 기각곡')); const b = row && row.querySelector('[data-act="reject"]'); return b ? b.dataset.id : null; })()`);
    expect(rejectId, '기각곡 행의 기각 버튼을 찾지 못함');
    await browser.click(`[data-act="reject"][data-id="${rejectId}"]`);
    await waitDialog('기각');
    await sleep(900);
    const pending = await withE2eDb((c) => c.query("SELECT count(*)::int n FROM pending_karaoke WHERE track_title = 'E2E 기각곡'"));
    expect(pending.rows[0].n === 0, '기각 후 대기 항목이 남음');
    const song = await withE2eDb((c) => c.query("SELECT count(*)::int n FROM karaoke_number WHERE song_title = 'E2E 기각곡'"));
    expect(song.rows[0].n === 0, '기각했는데 곡이 생성됨');
  });

  // B1: 공연 등록 → 수정 → 삭제
  await scenario('관리자: 공연 정보 등록·수정·삭제', viewport, async () => {
    await loginAdmin('/html/inf-admin.html', E2E_ADMIN.username, E2E_ADMIN.password);
    await browser.waitFor('document.getElementById("admin-section").style.display === "block"', 8000);
    await browser.click('#add-concert-btn');
    await browser.waitFor('document.getElementById("modal").style.display === "block"');
    await browser.type('#f-name', 'E2E 콘서트');
    await browser.setValue('#f-event_date', '2099-05-05');
    await browser.click('#modal-save');
    await sleep(900);
    let row = await withE2eDb((c) => c.query("SELECT id, event_date FROM concert WHERE name = 'E2E 콘서트'"));
    expect(row.rows.length === 1, `등록 실패: ${JSON.stringify(row.rows)}`);
    const id = row.rows[0].id;

    await browser.click(`[data-type="concert"].edit-btn[data-id="${id}"]`);
    await browser.waitFor('document.getElementById("modal").style.display === "block"');
    await browser.setValue('#f-name', 'E2E 콘서트 수정');
    await browser.click('#modal-save');
    await sleep(900);
    row = await withE2eDb((c) => c.query('SELECT name FROM concert WHERE id = $1', [id]));
    expect(row.rows[0].name === 'E2E 콘서트 수정', `수정 실패: ${row.rows[0].name}`);

    await browser.click(`[data-type="concert"].delete-btn[data-id="${id}"]`);
    await sleep(900);
    row = await withE2eDb((c) => c.query('SELECT count(*)::int n FROM concert WHERE id = $1', [id]));
    expect(row.rows[0].n === 0, '삭제 후에도 공연이 남음');
  });

  // B2: 공지 등록 → 수정 → 삭제
  await scenario('관리자: 공지 등록·수정·삭제', viewport, async () => {
    await loginAdmin('/html/inf-admin.html', E2E_ADMIN.username, E2E_ADMIN.password);
    await browser.waitFor('document.getElementById("admin-section").style.display === "block"', 8000);
    await browser.click('.tab-btn[data-tab="notice"]');
    await browser.click('#add-notice-btn');
    await browser.waitFor('document.getElementById("modal").style.display === "block"');
    await browser.setValue('#f-type', '안내');
    await browser.type('#f-content', 'E2E 공지 내용');
    await browser.click('#modal-save');
    await sleep(900);
    let row = await withE2eDb((c) => c.query("SELECT id FROM notice WHERE content = 'E2E 공지 내용'"));
    expect(row.rows.length === 1, `공지 등록 실패`);
    const id = row.rows[0].id;

    await browser.click(`[data-type="notice"].edit-btn[data-id="${id}"]`);
    await browser.waitFor('document.getElementById("modal").style.display === "block"');
    await browser.setValue('#f-content', 'E2E 공지 수정');
    await browser.click('#modal-save');
    await sleep(900);
    row = await withE2eDb((c) => c.query('SELECT content FROM notice WHERE id = $1', [id]));
    expect(row.rows[0].content === 'E2E 공지 수정', `공지 수정 실패: ${row.rows[0].content}`);

    await browser.click(`[data-type="notice"].delete-btn[data-id="${id}"]`);
    await sleep(900);
    row = await withE2eDb((c) => c.query('SELECT count(*)::int n FROM notice WHERE id = $1', [id]));
    expect(row.rows[0].n === 0, '공지 삭제 실패');
  });

  // B3: 잘못된 입력 — 이름 누락
  await scenario('관리자: 공연 이름 누락 시 저장 거부', viewport, async () => {
    await loginAdmin('/html/inf-admin.html', E2E_ADMIN.username, E2E_ADMIN.password);
    await browser.waitFor('document.getElementById("admin-section").style.display === "block"', 8000);
    await browser.click('#add-concert-btn');
    await browser.waitFor('document.getElementById("modal").style.display === "block"');
    await browser.click('#modal-save');
    await sleep(300);
    await waitDialog('콘서트 이름은 필수');
    const row = await withE2eDb((c) => c.query("SELECT count(*)::int n FROM concert"));
    expect(row.rows[0].n === 0, '이름 없이 공연이 저장됨');
  });

  // B4: API 오류 응답이 화면에 표시되는가
  await scenario('관리자: API 오류 응답이 사용자에게 표시됨', viewport, async () => {
    await loginAdmin('/html/inf-admin.html', E2E_ADMIN.username, E2E_ADMIN.password);
    await browser.waitFor('document.getElementById("admin-section").style.display === "block"', 8000);
    await browser.click('#add-concert-btn');
    await browser.waitFor('document.getElementById("modal").style.display === "block"');
    await browser.type('#f-name', 'E2E 오류 공연');
    await browser.evaluate(`(() => { const orig = window.fetch; window.fetch = async (u, o) => String(u).includes('/api/inf-admin') && o && o.method === 'POST' ? new Response(JSON.stringify({ success: false, error: 'E2E 강제 오류' }), { status: 200, headers: { 'content-type': 'application/json' } }) : orig(u, o); return true; })()`);
    await browser.click('#modal-save');
    await sleep(500);
    await waitDialog('E2E 강제 오류');
    const row = await withE2eDb((c) => c.query("SELECT count(*)::int n FROM concert WHERE name = 'E2E 오류 공연'"));
    expect(row.rows[0].n === 0, '오류 응답인데 DB 에 저장됨');
  });
}

// 가사 모달 (모바일 긴 가사 표시 포함)
async function lyricsSuite(viewport, lyricsKey, lyricsFirstLine) {
  await scenario('노래방: 가사 모달이 열리고 내용이 보임', viewport, async () => {
    await browser.goto('/html/ins.html');
    await browser.waitFor(`!!document.querySelector('.lyrics-btn[data-number="${lyricsKey}"]') && Object.keys(lyricsData || {}).length > 0`, 10000);
    await browser.click(`.lyrics-btn[data-number="${lyricsKey}"]`);
    await browser.waitFor('getComputedStyle(document.getElementById("lyricsModal")).display !== "none"', 5000);
    const text = await browser.evaluate('document.getElementById("lyricsModal").innerText');
    expect(text.includes(lyricsFirstLine.slice(0, 6)), `가사 내용이 표시되지 않음: ${text.slice(0, 80)}`);
  });
}

// ─────────────────────────────────────────────────────────────
async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const lyrics = JSON.parse(fs.readFileSync(path.join(ROOT, 'html', 'lyrics.json'), 'utf8'));
  const lyricsKey = Object.keys(lyrics)[0];
  const lyricsFirstLine = String(lyrics[lyricsKey]);

  ({ browser, proc } = await connectBrowser(PORT, PROFILE, BASE));
  try {
    await browser.viewport(VIEWPORTS.desktop.width, VIEWPORTS.desktop.height, false);
    for (const vp of ['desktop', 'mobile']) {
      await quizSuite(vp);
      await ticketingSuite(vp);
      await adminSuite(vp);
      await lyricsSuite(vp, lyricsKey, lyricsFirstLine);
    }
  } finally {
    browser.close();
    try { proc.kill(); } catch { /* 무시 */ }
  }

  const failed = results.filter((r) => r.status !== 'PASS');
  const out = path.join(OUT_DIR, `flows-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(out, JSON.stringify({ base: BASE, results }, null, 2));
  console.log(`[flows] 총 ${results.length}건, PASS ${results.length - failed.length}, FAIL ${failed.length}. 로그: ${out}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error('[flows] 실행 실패:', error.stack || error.message);
  try { proc?.kill(); } catch { /* 무시 */ }
  process.exit(2);
});
