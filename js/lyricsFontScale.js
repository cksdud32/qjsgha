// 가사 글자 크기 설정의 순수 로직(브라우저 전역 + Node 테스트 공용).
// 값은 "퍼센트"(기준 크기 대비). js/ins.js 가 window.LyricsFontScale 로 사용한다.
(function (root) {
    var MIN = 80;      // 기준(1.05rem)의 80% = 0.84rem
    var MAX = 200;     // 기준의 200% = 2.1rem
    var STEP = 10;     // 조절 간격 10%p (80~200 → 13단계)
    var DEFAULT = 100; // 기존 기본 크기

    function clamp(n) {
        if (n < MIN) return MIN;
        if (n > MAX) return MAX;
        return n;
    }

    // localStorage 저장값 → 유효한 퍼센트 정수.
    // 정수가 아니거나 / 범위를 벗어나거나 / STEP 배수가 아니면 기본값으로 처리한다.
    function parseStored(raw) {
        var n = Number(raw);
        if (!Number.isInteger(n) || n < MIN || n > MAX || n % STEP !== 0) return DEFAULT;
        return n;
    }

    // 팝업 내 크기 버튼 표시 여부: 'enabled' 만 켜짐, 그 외(없음/이상값)는 꺼짐.
    function parseShowControl(raw) {
        return raw === 'enabled';
    }

    root.LyricsFontScale = {
        MIN: MIN, MAX: MAX, STEP: STEP, DEFAULT: DEFAULT,
        clamp: clamp,
        parseStored: parseStored,
        parseShowControl: parseShowControl,
    };
})(typeof window !== 'undefined' ? window : globalThis);
