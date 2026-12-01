// 루프백 외 TCP 차단 테스트. 외부 네트워크에는 실제로 나가지 않는다.
// (차단은 DNS 조회 전에 일어나므로 외부 호스트 이름도 질의하지 않는다.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { installNetworkGuard } from '../scripts/local/network-guard.js';

installNetworkGuard({ ALLOW_EXTERNAL_FETCH: '' });

function tryConnect(options) {
  return new Promise((resolve) => {
    const socket = net.connect(options);
    socket.once('connect', () => { socket.destroy(); resolve({ connected: true }); });
    socket.once('error', (err) => { socket.destroy(); resolve({ connected: false, code: err.code }); });
  });
}

test('외부 IP 로의 TCP 연결은 LOCAL_GUARD_BLOCKED 로 차단된다', async () => {
  const r = await tryConnect({ host: '93.184.216.34', port: 80 });
  assert.equal(r.connected, false);
  assert.equal(r.code, 'LOCAL_GUARD_BLOCKED');
});

test('외부 호스트 이름은 DNS 조회 전에 차단된다', async () => {
  const r = await tryConnect({ host: 'example.invalid', port: 443 });
  assert.equal(r.code, 'LOCAL_GUARD_BLOCKED');
});

test('포트만 지정한 연결(host 기본값 localhost)은 막히지 않는다', async () => {
  const server = net.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const r = await tryConnect({ port: server.address().port });
    assert.equal(r.connected, true);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('127.0.0.1 루프백 연결은 허용된다', async () => {
  const server = net.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const r = await tryConnect({ host: '127.0.0.1', port: server.address().port });
    assert.equal(r.connected, true);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('원시 fetch(undici)도 같은 가드를 거쳐 차단된다', async () => {
  let caught;
  try {
    await fetch('https://example.invalid/');
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, 'fetch 가 실패해야 함');
  const code = caught.cause?.code ?? caught.code;
  assert.equal(code, 'LOCAL_GUARD_BLOCKED');
});

test('ALLOW_EXTERNAL_FETCH=1 이면 가드를 설치하지 않는다', () => {
  // 이미 설치된 프로세스에서는 false 를 돌려주고 다시 설치하지 않는다(멱등).
  assert.equal(installNetworkGuard({ ALLOW_EXTERNAL_FETCH: '1' }), false);
});
