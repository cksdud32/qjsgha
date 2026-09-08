function getInitials(text) {
    const CHO = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
    let result = '';
    for (const char of text) {
        const code = char.charCodeAt(0);
        result += (code >= 0xAC00 && code <= 0xD7A3)
            ? CHO[Math.floor((code - 0xAC00) / 588)]
            : char;
    }
    return result;
}

const TYPE_SELECTOR = {
    '일본 커버곡1': '.jap ul',
    '일본 커버곡2': '.ja ul',
    '오리지널':    '.kso ul',
    '오리지널 곡': '.kso ul',
    '한국 커버곡': '.kor ul'
};

function renderSongs(songs) {
    songs.forEach(song => {
        const ul = document.querySelector(TYPE_SELECTOR[song.song_type]);
        if (!ul) return;

        const li = document.createElement('li');
        const numText = song.number2 ? `${song.number1} / ${song.number2}` : String(song.number1);

        const p = document.createElement('p');
        p.textContent = `제목 : ${song.song_title} / 번호 : ${numText}`;
        li.appendChild(p);

        if (song.lyrics_key1) {
            const div = document.createElement('div');
            div.style.cssText = 'display: flex; flex-direction: column;';

            const btn1 = document.createElement('button');
            btn1.className = 'lyrics-btn';
            btn1.dataset.number = song.number1;
            btn1.textContent = song.lyrics_label ? `${song.lyrics_label} 가사 보기` : '가사 보기 (ver.1)';

            const btn2 = document.createElement('button');
            btn2.className = 'lyrics-btn';
            btn2.dataset.number = song.lyrics_key1;
            btn2.textContent = song.lyrics_label2 ? `${song.lyrics_label2} 가사 보기` : '가사 보기 (ver.2)';

            div.appendChild(btn1);
            div.appendChild(btn2);
            li.appendChild(div);
        } else {
            const btn = document.createElement('button');
            btn.className = 'lyrics-btn';
            btn.dataset.number = song.number1;
            btn.textContent = '가사 보기';
            li.appendChild(btn);
        }

        for (const [urlKey, labelKey] of [['link_url', 'link_label'], ['link_url2', 'link_label2']]) {
            if (!song[urlKey]) continue;
            const a = document.createElement('a');
            a.href = song[urlKey];
            a.textContent = song[labelKey] || '바로가기';
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            li.appendChild(a);
        }

        ul.appendChild(li);
    });
}

function highlightMatch(text, matchIndex, keyword) {
    const removedPattern = /제목\s*:\s*|번호\s*:\s*/gi;
    const removed = [];
    let m;
    while ((m = removedPattern.exec(text)) !== null) {
        removed.push({ start: m.index, end: m.index + m[0].length });
    }

    let cleanIdx = 0, startPos = -1, matchedLen = 0, kwIdx = 0;

    for (let i = 0; i < text.length; i++) {
        const isIgnored = /\s/.test(text[i]) || removed.some(r => i >= r.start && i < r.end);

        if (!isIgnored) {
            if (cleanIdx === matchIndex) startPos = i;
            if (cleanIdx >= matchIndex && kwIdx < keyword.length) { matchedLen++; kwIdx++; }
            cleanIdx++;
        } else if (startPos >= 0 && kwIdx < keyword.length) {
            matchedLen++;
        }

        if (startPos >= 0 && kwIdx >= keyword.length && !isIgnored) break;
    }

    if (startPos < 0 || matchedLen <= 0) return text;
    return text.slice(0, startPos) + '<mark>' + text.slice(startPos, startPos + matchedLen) + '</mark>' + text.slice(startPos + matchedLen);
}

function initSearch() {
    const searchInput = document.getElementById('searchInput');
    const results = document.getElementById('results');
    const contents = document.querySelectorAll('p:not(.popup3 p):not(.skq p):not(.open-popup3):not(footer p)');

    contents.forEach((el, idx) => { if (!el.id) el.id = 'content-' + idx; });

    let currentCategory = 'all';

    document.querySelectorAll('.song-filter button').forEach(btn => {
        btn.addEventListener('click', () => {
            currentCategory = currentCategory === btn.dataset.type ? 'all' : btn.dataset.type;
            document.querySelectorAll('.song-filter button').forEach(b => b.classList.remove('active'));
            document.querySelector(`.song-filter button[data-type="${currentCategory}"]`)?.classList.add('active');
            searchInput.dispatchEvent(new Event('input'));
        });
    });

    function clearHighlight() {
        contents.forEach(el => { el.style.backgroundColor = ''; el.style.color = ''; });
    }

    searchInput.addEventListener('input', () => {
        const keyword = searchInput.value.trim().toLowerCase().replace(/[\s/]+/g, '');
        if (!keyword || (/^[ㄱ-ㅎ]+$/.test(keyword) && keyword.length < 2)) {
            results.innerHTML = '';
            results.classList.remove('show-border');
            return;
        }

        results.innerHTML = '';
        let hasResults = false;

        contents.forEach(el => {
            const text = el.textContent || '';
            const cleanText = text.replace(/제목\s*:\s*/gi, '').replace(/번호\s*:\s*/gi, '').replace(/\s+/g, '').toLowerCase();
            const initials = getInitials(cleanText);

            let type = 'all';
            const parentDiv = el.closest('.jap, .ja, .kso, .kor');
            if (parentDiv) {
                if (parentDiv.classList.contains('jap') || parentDiv.classList.contains('ja')) type = 'jp';
                else if (parentDiv.classList.contains('kso')) type = 'origin';
                else if (parentDiv.classList.contains('kor')) type = 'kr';
            }
            if (currentCategory !== 'all' && currentCategory !== type) return;

            let matchIndex = -1;
            for (let i = 0; i <= cleanText.length - keyword.length; i++) {
                const matched = [...keyword].every((kChar, j) => kChar === cleanText[i + j] || kChar === initials[i + j]);
                if (matched) { matchIndex = i; break; }
            }

            if (matchIndex < 0) return;

            hasResults = true;
            const li = document.createElement('li');
            li.innerHTML = highlightMatch(text, matchIndex, keyword);
            results.appendChild(li);

            li.addEventListener('click', () => {
                const target = document.getElementById(el.id);
                if (!target) return;

                clearHighlight();
                searchInput.value = '';
                results.innerHTML = '';
                results.classList.remove('show-border');

                const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
                window.scrollTo({ top: target.getBoundingClientRect().top + scrollTop - 50, behavior: 'smooth' });

                const isDarkMode = document.body.classList.contains('dark-mode');
                target.style.backgroundColor = isDarkMode ? '#e7dfff' : '#370089';
                target.style.color = isDarkMode ? '#000000' : '#ffffff';
                setTimeout(() => { target.style.backgroundColor = ''; target.style.color = ''; }, 5000);
            });
        });

        results.classList.toggle('show-border', hasResults);
    });
}

function updateSongCount(songs) {
    const jp = songs.filter(s => s.song_type === '일본 커버곡1' || s.song_type === '일본 커버곡2').length;
    const origin = songs.filter(s => s.song_type === '오리지널' || s.song_type === '오리지널 곡').length;
    const kr = songs.filter(s => s.song_type === '한국 커버곡').length;
    const el = document.getElementById('song-count-info');
    if (el) el.textContent = `현재 곡 수:${jp + origin + kr}곡(일본 커버곡: ${jp}곡, 오리지널 곡: ${origin}곡, 한국 커버 곡 ${kr}곡)`;
}

function scrollToNum() {
    const targetNum = new URLSearchParams(window.location.search).get('num');
    if (!targetNum) return;

    const btn = document.querySelector(`.lyrics-btn[data-number="${targetNum}"]`);
    const target = btn?.closest('li')?.querySelector('p');
    if (!target) return;

    const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
    window.scrollTo({ top: target.getBoundingClientRect().top + scrollTop - 80, behavior: 'smooth' });

    const isDarkMode = document.body.classList.contains('dark-mode');
    target.style.backgroundColor = isDarkMode ? '#e7dfff' : '#370089';
    target.style.color = isDarkMode ? '#000000' : '#ffffff';
    setTimeout(() => { target.style.backgroundColor = ''; target.style.color = ''; }, 5000);
}

let lyricsData = {};

/* ── 가사 창이 열려 있는 동안 배경(노래방 목록/페이지) 스크롤 잠금 ──
 * iOS Safari 는 body { overflow:hidden } 만으로는 터치 스크롤을 막지 못하므로
 * position:fixed 로 실제로 고정하고, 닫을 때 원래 스크롤 위치를 복원한다.
 * 가사 영역(.modal-content)의 touchmove 는 건드리지 않아 가사 스크롤은 그대로 동작한다. */
let bgScrollLocked = false;
let savedScrollY = 0;
// 잠금 시 건드리는 body 인라인 스타일. 열기 전 값을 저장했다가 그대로 복원해
// 다른 기능이 걸어둔 인라인 스타일까지 지우지 않는다.
const BG_LOCK_PROPS = ['position', 'top', 'left', 'right', 'width', 'overflow', 'paddingRight'];
let savedBodyStyle = null;

function lockBackgroundScroll() {
    if (bgScrollLocked) return;
    savedScrollY = window.scrollY || window.pageYOffset || 0;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    const body = document.body;
    savedBodyStyle = {};
    BG_LOCK_PROPS.forEach(p => { savedBodyStyle[p] = body.style[p]; });
    body.style.position = 'fixed';
    body.style.top = `-${savedScrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) body.style.paddingRight = `${scrollbarWidth}px`;
    bgScrollLocked = true;
}

function unlockBackgroundScroll() {
    if (!bgScrollLocked) return;
    const body = document.body;
    if (savedBodyStyle) {
        BG_LOCK_PROPS.forEach(p => { body.style[p] = savedBodyStyle[p]; });
        savedBodyStyle = null;
    }
    bgScrollLocked = false;
    window.scrollTo(0, savedScrollY);
}

function openLyricsModal(title, content) {
    const modal = document.getElementById('lyricsModal');
    document.getElementById('modalTitle').innerText = title;
    document.getElementById('modalLyrics').innerText = content;
    modal.style.display = 'block';
    lockBackgroundScroll();

    // 실제로 스크롤되는 요소는 .modal-content (max-height:85vh; overflow-y:auto).
    // display:none 은 브라우저마다 스크롤 위치를 남겨두므로 표시·렌더링 후 직접 맨 위로.
    // 같은 곡을 다시 열든 다른 곡을 열든 항상 맨 위에서 시작.
    const mc = modal.querySelector('.modal-content');
    if (mc) {
        mc.scrollTop = 0;
        // iOS Safari 는 display 전환 직후 동기 scrollTop 이 무시될 수 있어 다음 프레임에 재적용.
        requestAnimationFrame(() => { mc.scrollTop = 0; });
    }
}

function closeLyricsModal() {
    document.getElementById('lyricsModal').style.display = 'none';
    unlockBackgroundScroll();
}

/* ── 가사 글자 크기: 설정 탭(#popup3)과 가사 팝업이 같은 값을 공유 ──
 * 값(퍼센트)은 :root 의 CSS 변수 --lyrics-font-scale 로만 반영한다.
 *  → 팝업이 열려 있어도 다시 렌더링/스크롤 초기화 없이 즉시 적용된다.
 *  → 팝업을 닫거나 다른 곡을 열어도 CSS 변수는 그대로라 유지된다.
 * localStorage: lyricsFontScale(퍼센트), lyricsFontControlInPopup('enabled'/'disabled'). */
const LFS = window.LyricsFontScale || {
    MIN: 80, MAX: 160, STEP: 10, DEFAULT: 100,
    clamp(n) { return Math.min(this.MAX, Math.max(this.MIN, n)); },
    parseStored(raw) {
        const n = Number(raw);
        return (Number.isInteger(n) && n >= this.MIN && n <= this.MAX && n % this.STEP === 0) ? n : this.DEFAULT;
    },
    parseShowControl(raw) { return raw === 'enabled'; },
};
const LS_SCALE_KEY = 'lyricsFontScale';
const LS_SHOWCTL_KEY = 'lyricsFontControlInPopup';

function readLS(k) { try { return localStorage.getItem(k); } catch { return null; } }
function writeLS(k, v) { try { localStorage.setItem(k, v); } catch { /* 저장 불가 무시 */ } }

let lyricsFontScale = LFS.parseStored(readLS(LS_SCALE_KEY));
let lyricsCtlInPopup = LFS.parseShowControl(readLS(LS_SHOWCTL_KEY));

function applyLyricsFontScale() {
    document.documentElement.style.setProperty('--lyrics-font-scale', String(lyricsFontScale / 100));
    const label = lyricsFontScale + '%';
    const a = document.getElementById('lyricsSizeValueSettings');
    const b = document.getElementById('lyricsSizeValuePopup');
    if (a) a.textContent = label;
    if (b) b.textContent = label;
    writeLS(LS_SCALE_KEY, String(lyricsFontScale));
}

function nudgeLyricsFontScale(dir) {
    if (dir === 'reset') lyricsFontScale = LFS.DEFAULT;
    else lyricsFontScale = LFS.clamp(lyricsFontScale + (dir === 'inc' ? LFS.STEP : -LFS.STEP));
    applyLyricsFontScale();
}

function setLyricsCtlInPopup(on) {
    lyricsCtlInPopup = !!on;
    writeLS(LS_SHOWCTL_KEY, on ? 'enabled' : 'disabled');
    const ctl = document.getElementById('lyricsSizeCtlPopup');
    if (ctl) ctl.hidden = !on;
    const tgl = document.getElementById('lyricsCtlToggle');
    if (tgl) tgl.textContent = on ? '표시함' : '표시 안 함';
}

function initLyricsFontControls() {
    applyLyricsFontScale();
    setLyricsCtlInPopup(lyricsCtlInPopup);

    // 설정 탭 · 가사 팝업 양쪽의 A-/A+/기본 버튼을 한 번에 위임 처리
    document.addEventListener('click', (e) => {
        const sizeBtn = e.target.closest('[data-lyrics-size]');
        if (sizeBtn) { nudgeLyricsFontScale(sizeBtn.dataset.lyricsSize); return; }
        if (e.target.closest('#lyricsCtlToggle')) setLyricsCtlInPopup(!lyricsCtlInPopup);
    });
}
// 이 스크립트는 <body> 끝에서 로드되므로 대상 요소가 이미 존재한다. 저장값을 즉시 반영.
initLyricsFontControls();

function initLyricsButtons() {
    document.querySelectorAll('.lyrics-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const content = lyricsData[btn.dataset.number] || '가사가 등록되지 않았습니다.';
            const title = btn.closest('li').querySelector('p').innerText;
            openLyricsModal(title, content);
        });
    });
}

document.addEventListener('DOMContentLoaded', async () => {
    try {
        const songsRes = await fetch('/api/get-inf?section=karaoke');
        if (!songsRes.ok) throw new Error(`곡 데이터 로드 실패 (${songsRes.status})`);
        const songs = await songsRes.json();

        renderSongs(songs);
        updateSongCount(songs);
        initSearch();
        initLyricsButtons();
        scrollToNum();

        fetch('lyrics.json')
            .then(r => r.json())
            .then(data => { lyricsData = data; })
            .catch(() => {});
    } catch (e) {
        console.error(e);
        document.querySelectorAll('.jap ul, .ja ul, .kso ul, .kor ul').forEach(ul => {
            const li = document.createElement('li');
            li.textContent = '곡 목록을 불러오지 못했습니다. 잠시 후 새로고침 해주세요.';
            li.style.color = 'tomato';
            ul.appendChild(li);
        });
    }

    document.getElementById('closeBtn').addEventListener('click', closeLyricsModal);

    // 딤 처리된 바깥 영역:
    //  - 짧게 탭하면 팝업을 닫는다(기존 동작 유지).
    //  - 배경을 잡고 드래그하면 팝업을 닫지 않고, 그 스크롤을 가사 영역(.modal-content)에만 전달한다.
    //    (뒤쪽 노래방 목록/페이지로는 전달하지 않는다.)
    (function setupBackdropInteraction() {
        const modal = document.getElementById('lyricsModal');
        let startY = 0;
        let onBackdrop = false;   // 이번 터치가 딤 영역에서 시작됐는가
        let dragged = false;      // 이번 터치가 드래그였는가

        modal.addEventListener('touchstart', (e) => {
            onBackdrop = (e.target === modal); // .modal-content 안이면 무시(가사 스크롤 그대로)
            dragged = false;
            startY = e.touches[0] ? e.touches[0].clientY : 0;
        }, { passive: true });

        modal.addEventListener('touchmove', (e) => {
            if (!onBackdrop) return;
            const y = e.touches[0] ? e.touches[0].clientY : startY;
            const dy = startY - y;
            if (Math.abs(dy) > 2) dragged = true;
            const mc = modal.querySelector('.modal-content');
            if (mc) mc.scrollTop += dy;      // 스크롤은 가사 영역으로만
            startY = y;
            e.preventDefault();              // 배경(목록/페이지)으로 전달 방지
        }, { passive: false });

        modal.addEventListener('click', (e) => {
            if (e.target !== e.currentTarget) return; // 가사 영역 클릭은 무시
            if (dragged) { dragged = false; return; } // 드래그 후 뗀 것은 닫지 않음
            closeLyricsModal();
        });
    })();
});
