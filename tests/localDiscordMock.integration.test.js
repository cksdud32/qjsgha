// Discord 노래방 알림 흐름 - 모의(mock) fetch 로 검증. 실제 Discord 로는 아무것도 나가지 않는다.
//
// 검증:
//   - 대상 서버 선택: 서버 소유자(owner_id)가 TARGET_USER_ID 와 같은 서버 채널에만 보낸다.
//   - 전송 요청: POST /channels/{id}/messages, Bot 인증 헤더, 대기 곡 내용이 본문에 있다.
//   - 현재 동작 기록: 대기 항목은 전송 후에도 삭제·표시되지 않으므로 다음 실행에 다시 보낸다.
//     (중복 방지 장치가 없다는 사실을 테스트로 고정해 둔다. 바꾸면 이 테스트를 함께 바꾼다.)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const pg = require('pg');

const dbUrl = process.env.DATABASE_URL || '';
const isTempLocalDb = /@127\.0\.0\.1:\d+\/qjsgha_test/.test(dbUrl) && !dbUrl.includes('placeholder');
const SKIP = !isTempLocalDb ? 'DATABASE_URL 이 임시 로컬 테스트 DB 가 아님' : false;

const OWNER_ID = 'it-owner-user';
const CRON_SECRET = 'it-cron-secret-2';
process.env.TARGET_USER_ID = OWNER_ID;
process.env.DISCORD_BOT_TOKEN = 'it-bot-token';
process.env.CRON_SECRET = CRON_SECRET;
process.env.SITE_BASE_URL = 'http://127.0.0.1:3000';
process.env.APP_ENV = 'local';

let server;
let base;
let pool;
let originalFetch;
const outbound = [];

function jsonResponse(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
}

// 모의 Discord: 어떤 URL 이 호출됐는지 기록하고 고정 응답을 돌려준다.
function mockDiscord(url, init) {
  const u = String(url);
  if (!u.startsWith('https://discord.com/api/v10/')) {
    outbound.push({ unexpected: u });
    return jsonResponse(599, { mocked: false, url: u });
  }
  outbound.push({ url: u, method: init?.method || 'GET', auth: init?.headers?.Authorization, body: init?.body });
  if (u.endsWith('/guilds/it-guild-owned')) return jsonResponse(200, { id: 'it-guild-owned', owner_id: OWNER_ID });
  if (u.endsWith('/guilds/it-guild-other')) return jsonResponse(200, { id: 'it-guild-other', owner_id: 'someone-else' });
  if (u.endsWith('/channels/it-chan-owned/messages')) return jsonResponse(200, { id: 'msg-1' });
  if (u.endsWith('/channels/it-chan-other/messages')) return jsonResponse(200, { id: 'msg-2' });
  return jsonResponse(404, { message: 'mock: not found' });
}

before(async () => {
  if (SKIP) return;
  const { pool: p } = await import(new URL('../lib/db.js', import.meta.url).href);
  pool = p;
  await pool.query(`INSERT INTO discord_channels (guild_id, channel_id) VALUES
      ('it-guild-owned', 'it-chan-owned'), ('it-guild-other', 'it-chan-other')
    ON CONFLICT (guild_id) DO UPDATE SET channel_id = EXCLUDED.channel_id`);
  await pool.query(`INSERT INTO pending_karaoke (track_title, tj_title, tj_artist, tj_number, nat_type, is_cover)
                    VALUES ('it-대기곡', 'it-TJ제목', 'it-TJ가수', '99001', 1, false)`);

  const { createApp } = await import(new URL('../scripts/local/server.js', import.meta.url).href);
  server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  originalFetch = globalThis.fetch;
  // 루프백(테스트 자신의 서버 호출)은 원래 fetch 로 보내고, 그 밖의 호출은 모두 모의 응답으로 처리한다.
  globalThis.fetch = async (input, init) => {
    const u = typeof input === 'string' ? input : input.url;
    if (u.startsWith('http://127.0.0.1:')) return originalFetch(input, init);
    return mockDiscord(u, init);
  };
});

after(async () => {
  if (SKIP) return;
  globalThis.fetch = originalFetch;
  await new Promise((r) => server.close(r));
  await pool.end().catch(() => {});
});

test('노래방 알림: 소유자 서버 채널에만 Bot 인증으로 대기 곡을 보낸다', { skip: SKIP }, async () => {
  outbound.length = 0;
  const res = await fetch(`${base}/api/discord-notify?type=karaoke`, {
    headers: { authorization: `Bearer ${CRON_SECRET}` },
  });
  const text = await res.text();
  assert.equal(res.status, 200, text);

  const sends = outbound.filter((c) => c.method === 'POST');
  const toOwned = sends.filter((c) => c.url.endsWith('/channels/it-chan-owned/messages'));
  const toOther = sends.filter((c) => c.url.endsWith('/channels/it-chan-other/messages'));
  assert.ok(toOwned.length >= 1, '소유자 서버 채널로 전송되어야 함');
  assert.equal(toOther.length, 0, '소유자가 아닌 서버 채널로는 보내면 안 됨');
  assert.equal(toOwned[0].auth, 'Bot it-bot-token');
  assert.match(toOwned[0].body, /it-대기곡/);
  assert.equal(outbound.filter((c) => c.unexpected).length, 0, '목록에 없는 외부 주소 호출이 있으면 안 됨');
});

test('노래방 알림 현재 동작: 전송 후에도 대기 항목이 남아 다음 실행에 다시 전송된다 (중복 방지 없음)', { skip: SKIP }, async () => {
  const runOnce = async () => {
    outbound.length = 0;
    await fetch(`${base}/api/discord-notify?type=karaoke`, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    return outbound.filter((c) => c.method === 'POST' && c.url.endsWith('/channels/it-chan-owned/messages')).length;
  };
  const first = await runOnce();
  const second = await runOnce();
  assert.ok(first >= 1 && second >= 1, '두 번째 실행에도 다시 보냄(현재 설계)');
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM pending_karaoke WHERE track_title = 'it-대기곡'`);
  assert.ok(rows[0].n >= 1, '대기 항목은 삭제되지 않음(현재 설계)');
});

test('콘서트 알림: 오늘(KST) 일정이 있으면 모든 구독 채널에 사이트 링크(SITE_BASE_URL)와 함께 보낸다', { skip: SKIP }, async () => {
  // 서버 코드와 같은 규칙으로 KST 오늘 날짜를 만든다.
  const todayKst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await pool.query(`INSERT INTO concert (name, event_date, date_label, status)
                    VALUES ('it-오늘공연', $1, 'it-오늘', '진행 예정')`, [todayKst]);

  outbound.length = 0;
  const res = await fetch(`${base}/api/discord-notify`, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
  const text = await res.text();
  assert.equal(res.status, 200, text);

  const sends = outbound.filter((c) => c.method === 'POST');
  const channels = sends.map((c) => c.url.split('/channels/')[1].split('/')[0]).sort();
  assert.deepEqual(channels, ['it-chan-other', 'it-chan-owned'], '구독 채널 전부에 보내야 함(소유자 필터 없음)');

  const body = JSON.parse(sends[0].body);
  assert.match(body.content, /오늘 류현준/);
  assert.equal(body.embeds[0].fields[0].value, 'it-오늘공연');
  // 링크는 SITE_BASE_URL 기준이어야 한다(운영 도메인 하드코딩 없음).
  assert.equal(body.embeds[0].description, '[자세한 정보 보기](http://127.0.0.1:3000/html/inf.html)');
  assert.equal(outbound.filter((c) => c.unexpected).length, 0);
});
