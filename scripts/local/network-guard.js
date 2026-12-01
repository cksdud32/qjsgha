// 로컬 개발용 TCP 가드: 루프백(127.0.0.1 / localhost / ::1) 이외의 모든 TCP 연결을 막는다.
//
// fetch(undici), http/https, pg, 서드파티 라이브러리 내부 연결 모두 결국 net.Socket.connect 를 거치므로
// 이 한 곳에서 막는다. 호스트 이름은 DNS 조회 전에 검사하므로 외부 DNS 질의도 나가지 않는다.
//
// 예외: ALLOW_EXTERNAL_FETCH=1 을 명시하면 해제된다(사용자 승인 후에만 사용).
// 한계: 자식 프로세스(spawn)나 네이티브 바이너리가 직접 여는 소켓은 이 가드 밖이다.

import net from 'node:net';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
let installed = false;

// net.Socket.connect 인자 형태(옵션 객체, (port, host), (path))를 host 로 정규화한다.
function targetHostOf(args) {
  // Node 내부는 옵션을 [options, cb] 배열로 감싸서 넘기기도 한다. 배열이면 첫 원소를 쓴다.
  let first = args[0];
  if (Array.isArray(first)) {
    args = first;
    first = args[0];
  }
  if (first !== null && typeof first === 'object') {
    if (first.path) return { ipc: true };
    return { host: first.host ?? 'localhost' };
  }
  if (typeof first === 'string' && !/^\d+$/.test(first)) return { ipc: true }; // 유닉스 소켓 경로
  const host = typeof args[1] === 'string' ? args[1] : 'localhost';
  return { host };
}

export function installNetworkGuard(env = process.env) {
  if (installed) return false;
  installed = true;
  if (env.ALLOW_EXTERNAL_FETCH === '1') return false;

  const original = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    const target = targetHostOf(args);
    if (!target.ipc && !LOOPBACK.has(target.host)) {
      const error = new Error(`[local-guard] 외부 네트워크 연결 차단: ${target.host}`);
      error.code = 'LOCAL_GUARD_BLOCKED';
      process.nextTick(() => this.destroy(error));
      return this;
    }
    return original.apply(this, args);
  };
  return true;
}
