// 가사 전체 팝업 공통 모듈. 노래방 페이지(js/ins.js)와 가사 검색 페이지(js/ino.js)가 함께 쓴다.
// 모양은 Common/lyricsModal.css, 글자 크기 계산은 js/lyricsFontScale.js(window.LyricsFontScale).
//
// 사용법 (페이지 스크립트보다 먼저 로드한다):
//   LyricsModal.open({ title, lyrics, highlights })
//       title      : 팝업 제목
//       lyrics     : 줄바꿈(\n)이 들어간 가사 문자열
//       highlights : (선택) 강조할 구절 [{ line, from, to }]
//                    line = lyrics 를 \n 으로 나눈 줄 번호(0부터), from/to = 앞뒤 공백을 뗀 그 줄에서의 범위.
//                    있으면 <mark> 로 강조하고 첫 번째 위치로 스크롤한다. 없으면 맨 위에서 시작한다.
//   LyricsModal.close()
//   LyricsModal.isOpen()
//
// 팝업 마크업은 이 모듈이 만든다. 페이지 HTML 에는 넣지 않는다.
// 페이지에 아래 요소가 있으면 자동으로 연결된다(없어도 동작):
//   [data-lyrics-size="dec|inc|reset"]  글자 크기 버튼
//   #lyricsSizeValueSettings            현재 크기 표시(설정 탭)
//   #lyricsCtlToggle                    "팝업에 크기 조절 버튼 표시" 전환 버튼
//   #lyricsWakeLockToggle               "가사 볼 때 화면 꺼짐 방지" 전환 버튼 (기본 켜짐)
//   #lyricsTapScrollToggle              "가사 화면 탭으로 넘기기" 전환 버튼 (기본 꺼짐)
//
// 화면이 좁으면(Common/lyricsModal.css 의 모바일 구간) 팝업이 전체 화면이 된다:
//   위 = 제목, 가운데 = 가사(여기만 스크롤), 아래 = 글자 크기 버튼·닫기.
// 그래서 스크롤되는 요소가 PC(.modal-content)와 모바일(.lyrics-box)에서 다르다 → getScroller() 로 구한다.
(function (root) {
    var MARKUP =
        '<div class="modal-content">' +
            '<div class="close-wrapper">' +
                '<span class="lyrics-size-ctl" id="lyricsSizeCtlPopup" hidden>' +
                    '<button type="button" class="lyrics-size-btn" data-lyrics-size="dec" aria-label="가사 글자 작게">A&minus;</button>' +
                    '<span class="lyrics-size-value" id="lyricsSizeValuePopup" aria-live="polite">100%</span>' +
                    '<button type="button" class="lyrics-size-btn" data-lyrics-size="inc" aria-label="가사 글자 크게">A&plus;</button>' +
                    '<button type="button" class="lyrics-size-btn lyrics-size-reset" data-lyrics-size="reset">기본</button>' +
                '</span>' +
                '<button type="button" id="closeBtn" class="close-btn">닫기</button>' +
            '</div>' +
            '<div id="modalTitle" class="modal-title"></div>' +
            '<div class="lyrics-box">' +
                '<div id="modalLyrics"></div>' +
            '</div>' +
        '</div>';

    var modal = document.getElementById('lyricsModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'lyricsModal';
        modal.className = 'modal';
        modal.innerHTML = MARKUP;
        document.body.appendChild(modal);
    }
    var content = modal.querySelector('.modal-content');
    var lyricsBox = modal.querySelector('.lyrics-box');
    var titleEl = document.getElementById('modalTitle');
    var lyricsEl = document.getElementById('modalLyrics');

    function readLS(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function writeLS(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 저장 불가 무시 */ } }

    // 실제로 스크롤되는 요소. 모바일 전체 화면에서는 가사 상자, 그 외에는 팝업 카드 전체.
    function getScroller() {
        var overflow = getComputedStyle(lyricsBox).overflowY;
        return (overflow === 'auto' || overflow === 'scroll') ? lyricsBox : content;
    }

    // 두 손가락으로 확대한 상태인지. 확대 중에는 화면을 밀어 팝업의 가려진 부분을 볼 수 있어야 한다.
    function isZoomed() {
        return !!(window.visualViewport && window.visualViewport.scale > 1.01);
    }

    /* ── 팝업이 열려 있는 동안 배경 스크롤 잠금 ──
     * iOS Safari 는 body { overflow:hidden } 만으로는 터치 스크롤을 막지 못하므로
     * position:fixed 로 실제로 고정하고, 닫을 때 원래 스크롤 위치를 복원한다.
     * 잠글 때 건드리는 body 인라인 스타일은 열기 전 값을 저장했다가 그대로 되돌린다. */
    var LOCK_PROPS = ['position', 'top', 'left', 'right', 'width', 'overflow', 'paddingRight'];
    var locked = false;
    var savedScrollY = 0;
    var savedBodyStyle = null;

    function lockBackgroundScroll() {
        if (locked) return;
        savedScrollY = window.scrollY || window.pageYOffset || 0;
        var scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
        var body = document.body;
        savedBodyStyle = {};
        LOCK_PROPS.forEach(function (p) { savedBodyStyle[p] = body.style[p]; });
        body.style.position = 'fixed';
        body.style.top = '-' + savedScrollY + 'px';
        body.style.left = '0';
        body.style.right = '0';
        body.style.width = '100%';
        body.style.overflow = 'hidden';
        if (scrollbarWidth > 0) body.style.paddingRight = scrollbarWidth + 'px';
        locked = true;
    }

    function unlockBackgroundScroll() {
        if (!locked) return;
        var body = document.body;
        LOCK_PROPS.forEach(function (p) { body.style[p] = savedBodyStyle[p]; });
        savedBodyStyle = null;
        locked = false;
        window.scrollTo(0, savedScrollY);
    }

    /* ── 열기 / 닫기 ── */
    function renderLyrics(lyrics, highlights) {
        var byLine = {};
        (highlights || []).forEach(function (h) { if (!(h.line in byLine)) byLine[h.line] = h; });

        lyricsEl.textContent = '';
        var firstMark = null;
        String(lyrics == null ? '' : lyrics).replace(/\r/g, '').split('\n').forEach(function (line, i) {
            if (i > 0) lyricsEl.appendChild(document.createTextNode('\n'));
            var text = line.trim();
            var h = byLine[i];
            if (!h) { lyricsEl.appendChild(document.createTextNode(text)); return; }
            lyricsEl.appendChild(document.createTextNode(text.slice(0, h.from)));
            var mark = document.createElement('mark');
            mark.textContent = text.slice(h.from, h.to);
            lyricsEl.appendChild(mark);
            lyricsEl.appendChild(document.createTextNode(text.slice(h.to)));
            if (!firstMark) firstMark = mark;
        });
        return firstMark;
    }

    /* ── 화면 꺼짐 방지 ──
     * 가사가 열려 있는 동안 화면이 꺼지거나 어두워지지 않게 한다(Screen Wake Lock).
     * 지원하지 않는 브라우저·절전 모드에서는 조용히 넘어간다. 탭을 떠나면 브라우저가 풀어 버리므로 돌아오면 다시 건다. */
    var LS_WAKELOCK_KEY = 'lyricsWakeLock';        // 'disabled' 만 꺼짐. 기본 켜짐
    var wakeLockSupported = !!(navigator.wakeLock && navigator.wakeLock.request);
    var wakeLockEnabled = readLS(LS_WAKELOCK_KEY) !== 'disabled';
    var wakeLock = null;

    function acquireWakeLock() {
        if (!wakeLockSupported || !wakeLockEnabled || wakeLock || !isOpen()) return;
        if (document.visibilityState !== 'visible') return;
        navigator.wakeLock.request('screen').then(function (lock) {
            if (!isOpen() || !wakeLockEnabled) { lock.release().catch(function () {}); return; }
            wakeLock = lock;
            lock.addEventListener('release', function () { if (wakeLock === lock) wakeLock = null; });
        }).catch(function () { /* 절전 모드 등: 평소처럼 동작 */ });
    }

    function releaseWakeLock() {
        if (!wakeLock) return;
        var lock = wakeLock;
        wakeLock = null;
        lock.release().catch(function () {});
    }

    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') acquireWakeLock();
    });

    /* ── 뒤로가기로 닫기 ──
     * 열 때 기록을 하나 쌓아 두고, 휴대폰·브라우저의 뒤로가기를 누르면 페이지를 떠나는 대신 팝업만 닫는다.
     * 닫기 버튼 등으로 닫을 때는 쌓아 둔 기록을 직접 되돌린다(그때 오는 popstate 는 건너뛴다). */
    var historyPushed = false;
    var pendingBacks = 0;

    function pushHistory() {
        if (historyPushed) return;
        // 방금 닫으며 되돌린 기록이 아직 처리 중이면(닫자마자 다시 연 경우) 지금 쌓지 않는다.
        // 지금 쌓으면 그 되돌리기가 새 기록을 지나쳐, 다음에 닫을 때 페이지를 떠나게 된다. popstate 가 온 뒤에 쌓는다.
        if (pendingBacks > 0) return;
        try { history.pushState({ lyricsModal: true }, ''); historyPushed = true; } catch (e) { /* 기록 사용 불가 무시 */ }
    }

    window.addEventListener('popstate', function () {
        if (pendingBacks > 0) {
            // 우리가 직접 되돌린 기록. 브라우저가 이때 스크롤 위치를 다시 잡으며 몇 px 어긋날 수 있어 한 번 더 맞춘다.
            pendingBacks--;
            if (isOpen()) pushHistory(); else window.scrollTo(0, savedScrollY);
            return;
        }
        if (isOpen()) hide();
    });

    function open(options) {
        var opts = options || {};
        titleEl.textContent = opts.title == null ? '' : String(opts.title);
        var firstMark = renderLyrics(opts.lyrics, opts.highlights);

        pushHistory();   // 배경을 고정하기 전에 쌓아야 이 시점의 스크롤 위치가 기록에 남는다
        modal.style.display = 'block';
        document.body.classList.add('lyrics-modal-open'); // CSS 가 모바일에서 화면에 떠 있는 메뉴 버튼을 숨기는 데 쓴다
        lockBackgroundScroll();
        acquireWakeLock();

        // display:none 은 브라우저마다 스크롤 위치를 남겨두므로 표시 직후 직접 위치를 잡고,
        // iOS Safari 가 동기 scrollTop 을 무시하는 경우를 대비해 다음 프레임에 다시 잡는다.
        function place() {
            var scroller = getScroller();
            if (!firstMark) { scroller.scrollTop = 0; return; }
            var offset = firstMark.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
            scroller.scrollTop = Math.max(0, scroller.scrollTop + offset - scroller.clientHeight / 3);
        }
        place();
        requestAnimationFrame(place);
    }

    // 화면에서 내리기만 한다(기록은 건드리지 않는다). 뒤로가기로 닫힐 때 쓴다.
    function hide() {
        historyPushed = false;
        modal.style.display = 'none';
        document.body.classList.remove('lyrics-modal-open');
        unlockBackgroundScroll();
        releaseWakeLock();
    }

    function close() {
        if (!isOpen()) return;
        var pushed = historyPushed;
        hide();
        if (pushed) { pendingBacks++; history.back(); }
    }

    function isOpen() {
        return modal.style.display === 'block';
    }

    document.getElementById('closeBtn').addEventListener('click', close);
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && isOpen()) close();
    });

    /* ── 딤 처리된 바깥 영역 ──
     *  - 짧게 탭/클릭하면 팝업을 닫는다.
     *  - 바깥을 잡고 끌면 닫지 않고, 그 스크롤을 가사 영역(.modal-content)에만 전달한다(뒤 페이지로는 전달하지 않는다). */
    (function setupBackdrop() {
        var startY = 0;
        var onBackdrop = false;
        var dragged = false;

        modal.addEventListener('touchstart', function (e) {
            onBackdrop = (e.target === modal);
            dragged = false;
            startY = e.touches[0] ? e.touches[0].clientY : 0;
        }, { passive: true });

        modal.addEventListener('touchmove', function (e) {
            if (!onBackdrop) return;
            if (isZoomed() || e.touches.length > 1) return; // 확대 중·두 손가락: 화면 이동과 확대를 막지 않는다
            var y = e.touches[0] ? e.touches[0].clientY : startY;
            var dy = startY - y;
            if (Math.abs(dy) > 2) dragged = true;
            getScroller().scrollTop += dy;
            startY = y;
            e.preventDefault();
        }, { passive: false });

        modal.addEventListener('click', function (e) {
            if (e.target !== modal) return;
            if (dragged) { dragged = false; return; }
            close();
        });
    })();

    /* ── 탭으로 넘기기 (기본 꺼짐) ──
     * 켜 두면 가사 화면의 아래쪽 절반을 누를 때 한 화면만큼 내려가고, 위쪽 절반을 누르면 올라간다.
     * 한 손으로 밀지 않고 톡 눌러 넘기기 위한 기능. 버튼을 누르거나 글자를 선택하는 중에는 넘기지 않는다. */
    var LS_TAPSCROLL_KEY = 'lyricsTapScroll';      // 'enabled' 만 켜짐. 기본 꺼짐
    var TAP_SCROLL_RATIO = 0.8;                    // 한 번에 넘기는 양(보이는 높이 대비). 앞 화면의 끝 줄이 조금 남게
    var tapScrollEnabled = readLS(LS_TAPSCROLL_KEY) === 'enabled';

    content.addEventListener('click', function (e) {
        if (!tapScrollEnabled) return;
        if (e.target.closest('button, a, .close-wrapper')) return;
        var selection = window.getSelection && window.getSelection();
        if (selection && String(selection).length > 0) return;
        var scroller = getScroller();
        var rect = scroller.getBoundingClientRect();
        if (e.clientY < rect.top || e.clientY > rect.bottom) return; // 제목 줄 등 가사 밖은 무시
        var down = e.clientY >= rect.top + rect.height / 2;
        scroller.scrollBy({ top: (down ? 1 : -1) * scroller.clientHeight * TAP_SCROLL_RATIO, behavior: 'smooth' });
    });

    /* ── 가사 글자 크기 ──
     * 값(퍼센트)은 :root 의 CSS 변수 --lyrics-font-scale 로만 반영한다. 팝업이 열려 있어도 다시 그리지 않고 즉시 적용된다.
     * localStorage: lyricsFontScale(퍼센트), lyricsFontControlInPopup('enabled'/'disabled'). 페이지끼리 같은 값을 쓴다. */
    var LFS = root.LyricsFontScale || {
        MIN: 80, MAX: 200, STEP: 10, DEFAULT: 100,
        clamp: function (n) { return Math.min(this.MAX, Math.max(this.MIN, n)); },
        parseStored: function (raw) {
            var n = Number(raw);
            return (Number.isInteger(n) && n >= this.MIN && n <= this.MAX && n % this.STEP === 0) ? n : this.DEFAULT;
        },
        parseShowControl: function (raw) { return raw === 'enabled'; }
    };
    var LS_SCALE_KEY = 'lyricsFontScale';
    var LS_SHOWCTL_KEY = 'lyricsFontControlInPopup';

    var fontScale = LFS.parseStored(readLS(LS_SCALE_KEY));
    var controlInPopup = LFS.parseShowControl(readLS(LS_SHOWCTL_KEY));

    function applyFontScale() {
        document.documentElement.style.setProperty('--lyrics-font-scale', String(fontScale / 100));
        var label = fontScale + '%';
        ['lyricsSizeValueSettings', 'lyricsSizeValuePopup'].forEach(function (id) {
            var el = document.getElementById(id);
            if (el) el.textContent = label;
        });
        writeLS(LS_SCALE_KEY, String(fontScale));
    }

    function nudgeFontScale(dir) {
        if (dir === 'reset') fontScale = LFS.DEFAULT;
        else fontScale = LFS.clamp(fontScale + (dir === 'inc' ? LFS.STEP : -LFS.STEP));
        applyFontScale();
    }

    function setControlInPopup(on) {
        controlInPopup = !!on;
        writeLS(LS_SHOWCTL_KEY, controlInPopup ? 'enabled' : 'disabled');
        var ctl = document.getElementById('lyricsSizeCtlPopup');
        if (ctl) ctl.hidden = !controlInPopup;
        var toggle = document.getElementById('lyricsCtlToggle');
        if (toggle) toggle.textContent = controlInPopup ? '표시함' : '표시 안 함';
    }

    function setWakeLockEnabled(on) {
        wakeLockEnabled = !!on;
        writeLS(LS_WAKELOCK_KEY, wakeLockEnabled ? 'enabled' : 'disabled');
        var toggle = document.getElementById('lyricsWakeLockToggle');
        if (toggle) {
            toggle.textContent = !wakeLockSupported ? '지원 안 함' : (wakeLockEnabled ? '켜짐' : '꺼짐');
            toggle.disabled = !wakeLockSupported;
        }
        if (wakeLockEnabled) acquireWakeLock(); else releaseWakeLock();
    }

    function setTapScrollEnabled(on) {
        tapScrollEnabled = !!on;
        writeLS(LS_TAPSCROLL_KEY, tapScrollEnabled ? 'enabled' : 'disabled');
        var toggle = document.getElementById('lyricsTapScrollToggle');
        if (toggle) toggle.textContent = tapScrollEnabled ? '켜짐' : '꺼짐';
    }

    applyFontScale();
    setControlInPopup(controlInPopup);
    setWakeLockEnabled(wakeLockEnabled);
    setTapScrollEnabled(tapScrollEnabled);

    // 설정 탭 · 팝업 양쪽의 크기 버튼과 전환 버튼들을 한 번에 위임 처리
    document.addEventListener('click', function (e) {
        var sizeBtn = e.target.closest('[data-lyrics-size]');
        if (sizeBtn) { nudgeFontScale(sizeBtn.dataset.lyricsSize); return; }
        if (e.target.closest('#lyricsCtlToggle')) { setControlInPopup(!controlInPopup); return; }
        if (e.target.closest('#lyricsWakeLockToggle')) { if (wakeLockSupported) setWakeLockEnabled(!wakeLockEnabled); return; }
        if (e.target.closest('#lyricsTapScrollToggle')) setTapScrollEnabled(!tapScrollEnabled);
    });

    root.LyricsModal = { open: open, close: close, isOpen: isOpen };
})(window);
