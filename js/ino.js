// 가사 검색 페이지(html/ino.html). 검색 로직은 js/lyricsSearch.js(window.LyricsSearch)에 있다.
// 가사 데이터: html/lyrics-all.json (scripts/lyrics/build-library.mjs 가 가사원본/*.txt 로 만든다).
//   [{ id, title, label, type, group, album, lyrics }]
(function () {
    const LS = window.LyricsSearch;
    const DATA_URL = 'lyrics-all.json';
    const MAX_RESULTS = 100;   // 한 번에 그리는 결과 수(짧은 검색어로 수백 곡이 걸릴 때 화면 보호)
    const INPUT_DELAY = 120;   // 입력이 멈춘 뒤 검색하기까지(ms)
    const HINT_DEFAULT = `${LS.MIN_QUERY}글자 이상 입력하면 검색됩니다. 가사 한 구절만 기억나도 곡을 찾을 수 있습니다.`;

    const $ = (id) => document.getElementById(id);
    const searchInput = $('searchInput');
    const searchStatus = $('searchStatus');
    const resultsEl = $('results');
    const songListEl = $('songList');
    const songListEmpty = $('songListEmpty');
    const songCountEl = $('songCount');
    const resultTemplate = $('resultTemplate');
    const songTemplate = $('songTemplate');

    let prepared = [];   // LS.prepareSong 결과(화면 표시 순서)

    // ── 정렬: 숫자 → 영문 → 한글 초성 순 (노래방 페이지와 같은 기준) ──
    function titleSortKey(title) {
        const ch = (title || '')[0] || '';
        if (/\d/.test(ch)) return '0_' + title;
        if (/[A-Za-z]/.test(ch)) return '1_' + ch.toLowerCase() + '_' + title.toLowerCase();
        const code = ch.charCodeAt(0);
        if (code >= 0xAC00 && code <= 0xD7A3) {
            return '2_' + String(Math.floor((code - 0xAC00) / 588)).padStart(2, '0') + '_' + title;
        }
        return '3_' + title;
    }

    function sortSongs(songs) {
        return songs.slice().sort((a, b) => {
            const byTitle = titleSortKey(a.title).localeCompare(titleSortKey(b.title), 'ko');
            if (byTitle !== 0) return byTitle;
            return String(a.label || '').localeCompare(String(b.label || ''), 'ko');
        });
    }

    // ── 강조 표시: 원문을 [앞, 일치, 뒤]로 나눠 일치 부분만 <mark> 로 감싼다 (innerHTML 미사용) ──
    function fillWithMark(el, text, range) {
        el.textContent = '';
        if (!range) { el.textContent = text; return; }
        const [before, hit, after] = LS.splitByRange(text, range);
        if (before) el.appendChild(document.createTextNode(before));
        const mark = document.createElement('mark');
        mark.textContent = hit;
        el.appendChild(mark);
        if (after) el.appendChild(document.createTextNode(after));
    }

    // ── 가사 전체 팝업: 공통 모듈 Common/lyricsModal.js ──
    function displayTitle(song) {
        return song.label ? `${song.title} (${song.label})` : song.title;
    }

    // result 가 있으면(검색 결과에서 연 경우) 찾은 구절을 강조하고 첫 번째 위치로 스크롤한다.
    function openLyrics(item, result) {
        const highlights = result
            ? result.hits.map((h) => ({ line: item.lines[h.index].lineNo, from: h.range.from, to: h.range.to }))
            : [];
        window.LyricsModal.open({ title: displayTitle(item.song), lyrics: item.song.lyrics, highlights });
    }

    // ── 전체 곡 목록 ──
    function renderSongList() {
        songListEl.textContent = '';
        const frag = document.createDocumentFragment();
        prepared.forEach((item) => {
            const node = songTemplate.content.cloneNode(true);
            node.querySelector('.song-title').textContent = item.song.title;
            node.querySelector('.result-label').textContent = item.song.label || '';
            node.querySelector('.song-item').addEventListener('click', () => openLyrics(item, null));
            frag.appendChild(node);
        });
        songListEl.appendChild(frag);

        const titles = new Set(prepared.map((item) => item.song.title));
        songCountEl.textContent = prepared.length ? `${titles.size}곡` : '';
    }

    // ── 검색 ──
    function renderResults(results) {
        resultsEl.textContent = '';
        const frag = document.createDocumentFragment();
        results.slice(0, MAX_RESULTS).forEach((result) => {
            const item = result.prepared;
            const node = resultTemplate.content.cloneNode(true);

            fillWithMark(node.querySelector('.result-title'), item.song.title, result.title);
            node.querySelector('.result-label').textContent = item.song.label || '';

            const lines = LS.snippet(result);
            const lineEls = node.querySelectorAll('.snippet-line');
            lineEls.forEach((el, i) => {
                const line = lines[i];
                el.classList.toggle('is-match', !!(line && line.match));
                if (line) fillWithMark(el, line.text, line.range);
                else el.textContent = '';
            });

            const more = node.querySelector('.result-more');
            more.textContent = result.hits.length > 1 ? `가사 전체 보기 · 일치 ${result.hits.length}곳` : '가사 전체 보기';

            node.querySelector('.result-card').addEventListener('click', () => openLyrics(item, result));
            frag.appendChild(node);
        });
        resultsEl.appendChild(frag);
        resultsEl.scrollTop = 0;
    }

    function runSearch() {
        const query = searchInput.value;
        if (!LS.isSearchable(query)) {
            resultsEl.textContent = '';
            searchStatus.textContent = HINT_DEFAULT;
            return;
        }
        if (prepared.length === 0) {
            resultsEl.textContent = '';
            searchStatus.textContent = '가사 데이터를 아직 불러오지 못했습니다.';
            return;
        }

        const results = LS.search(prepared, query);
        renderResults(results);

        const shown = query.trim();
        if (results.length === 0) {
            searchStatus.textContent = `"${shown}"에 해당하는 가사나 곡 제목을 찾지 못했습니다.`;
        } else if (results.length > MAX_RESULTS) {
            searchStatus.textContent = `"${shown}" 검색 결과 ${results.length}곡 중 ${MAX_RESULTS}곡을 표시합니다. 검색어를 더 길게 입력해 보세요.`;
        } else {
            searchStatus.textContent = `"${shown}" 검색 결과 ${results.length}곡`;
        }
    }

    let inputTimer = null;
    searchInput.addEventListener('input', () => {
        clearTimeout(inputTimer);
        inputTimer = setTimeout(runSearch, INPUT_DELAY);
    });
    // Enter 는 기다리지 않고 바로 검색
    searchInput.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        clearTimeout(inputTimer);
        runSearch();
    });

    // ── 시작: 가사 데이터 불러오기. 주소에 ?q=검색어 가 있으면 바로 검색한다 ──
    async function init() {
        try {
            const res = await fetch(DATA_URL);
            if (!res.ok) throw new Error(`가사 데이터 로드 실패 (${res.status})`);
            const songs = await res.json();
            prepared = sortSongs(songs).map(LS.prepareSong);
            renderSongList();
        } catch (e) {
            console.error(e);
            songListEmpty.textContent = '곡 목록을 불러오지 못했습니다. 잠시 후 새로고침 해주세요.';
            searchStatus.textContent = '가사 데이터를 불러오지 못했습니다. 잠시 후 새로고침 해주세요.';
            return;
        }

        const initial = new URLSearchParams(window.location.search).get('q');
        if (initial) searchInput.value = initial;
        if (searchInput.value) runSearch();
    }

    init();
})();
