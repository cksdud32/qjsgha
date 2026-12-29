// 가사 검색의 순수 로직(브라우저 전역 + Node 테스트 공용).
// js/ino.js 가 window.LyricsSearch 로 사용한다. DOM 은 다루지 않는다.
//
// 검색 기준:
//  - 대소문자와 공백을 무시한다. ("찾은구절" 로 "찾은 구절" 을 찾는다)
//  - 검색어는 최소 MIN_QUERY 글자(공백 제외). 최대 길이 제한은 없다.
//  - 곡 제목은 초성으로도 찾는다(노래방 페이지와 같은 방식). 가사는 입력한 글자 그대로만 찾는다.
//  - 가사는 줄 단위로 찾고, 결과에는 찾은 줄과 그 위아래 CONTEXT 줄(빈 줄 제외)을 함께 준다.
(function (root) {
    var MIN_QUERY = 2;
    var CONTEXT = 2;
    var CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

    // 공백(일반 공백·폭 없는 공백 포함)인지
    function isSpace(ch) {
        return /[\s\u200B-\u200D\uFEFF]/.test(ch);
    }

    // 공백을 빼고 소문자로 바꾼 문자열과, 각 글자의 원문 위치(map)를 함께 돌려준다.
    function compact(text) {
        var src = String(text == null ? '' : text);
        var out = '';
        var map = [];
        for (var i = 0; i < src.length; i++) {
            var ch = src[i];
            if (isSpace(ch)) continue;
            var lower = ch.toLowerCase();
            out += lower.length === 1 ? lower : ch; // 길이가 달라지는 글자는 그대로 둬 위치가 어긋나지 않게
            map.push(i);
        }
        return { text: out, map: map };
    }

    function normalizeQuery(query) {
        return compact(query).text;
    }

    function isSearchable(query) {
        return normalizeQuery(query).length >= MIN_QUERY;
    }

    function initialsOf(text) {
        var out = '';
        for (var i = 0; i < text.length; i++) {
            var code = text.charCodeAt(i);
            out += (code >= 0xAC00 && code <= 0xD7A3) ? CHO[Math.floor((code - 0xAC00) / 588)] : text[i];
        }
        return out;
    }

    // 곡 하나를 검색하기 좋은 형태로 미리 바꿔 둔다(곡 목록을 받은 직후 한 번만).
    function prepareSong(song) {
        var titleC = compact(song.title);
        var rawLines = String(song.lyrics == null ? '' : song.lyrics).replace(/\r/g, '').split('\n');
        var lines = [];
        for (var i = 0; i < rawLines.length; i++) {
            var c = compact(rawLines[i]);
            if (c.text.length === 0) continue; // 빈 줄은 검색·미리보기 대상에서 뺀다
            lines.push({ raw: rawLines[i].trim(), c: compact(rawLines[i].trim()), lineNo: i });
        }
        return { song: song, titleC: titleC, titleInitials: initialsOf(titleC.text), lines: lines };
    }

    // 제목에서 찾기: 글자 그대로 또는 초성. 찾으면 압축 문자열 기준 시작 위치, 없으면 -1.
    function findInTitle(prepared, q) {
        var text = prepared.titleC.text;
        var ini = prepared.titleInitials;
        for (var i = 0; i + q.length <= text.length; i++) {
            var ok = true;
            for (var j = 0; j < q.length; j++) {
                if (q[j] !== text[i + j] && q[j] !== ini[i + j]) { ok = false; break; }
            }
            if (ok) return i;
        }
        return -1;
    }

    // 압축 문자열 기준 [start, start+length) 를 원문 기준 [from, to) 로 바꾼다.
    function toRawRange(c, start, length) {
        return { from: c.map[start], to: c.map[start + length - 1] + 1 };
    }

    // 원문을 [앞, 일치, 뒤] 세 조각으로 나눈다.
    function splitByRange(raw, range) {
        return [raw.slice(0, range.from), raw.slice(range.from, range.to), raw.slice(range.to)];
    }

    // 한 곡에서 찾기. 없으면 null.
    //   title : 제목에서 찾은 원문 범위 {from,to} 또는 null
    //   hits  : 가사에서 찾은 줄 [{ index(빈 줄 제외 순번), range }]
    function searchSong(prepared, query) {
        var q = normalizeQuery(query);
        if (q.length < MIN_QUERY) return null;

        var title = null;
        var ti = findInTitle(prepared, q);
        if (ti >= 0) title = toRawRange(prepared.titleC, ti, q.length);

        var hits = [];
        for (var i = 0; i < prepared.lines.length; i++) {
            var line = prepared.lines[i];
            var at = line.c.text.indexOf(q);
            if (at >= 0) hits.push({ index: i, range: toRawRange(line.c, at, q.length) });
        }

        if (!title && hits.length === 0) return null;
        return { prepared: prepared, title: title, hits: hits };
    }

    // 전체 곡에서 찾기. 제목이 맞은 곡을 앞에, 가사만 맞은 곡을 뒤에 둔다(각각 받은 순서 유지).
    function search(preparedList, query) {
        var byTitle = [];
        var byLyrics = [];
        for (var i = 0; i < preparedList.length; i++) {
            var r = searchSong(preparedList[i], query);
            if (!r) continue;
            (r.title ? byTitle : byLyrics).push(r);
        }
        return byTitle.concat(byLyrics);
    }

    // 미리보기 줄: 찾은 줄과 위아래 CONTEXT 줄. 가사에서 못 찾은 곡(제목만 일치)은 첫 줄들을 준다.
    //   [{ text, match: boolean, range: {from,to}|null }]
    function snippet(result) {
        var lines = result.prepared.lines;
        var out = [];
        if (result.hits.length === 0) {
            for (var k = 0; k < Math.min(lines.length, CONTEXT + 1); k++) {
                out.push({ text: lines[k].raw, match: false, range: null });
            }
            return out;
        }
        var hit = result.hits[0];
        var from = Math.max(0, hit.index - CONTEXT);
        var to = Math.min(lines.length - 1, hit.index + CONTEXT);
        for (var i = from; i <= to; i++) {
            out.push({ text: lines[i].raw, match: i === hit.index, range: i === hit.index ? hit.range : null });
        }
        return out;
    }

    root.LyricsSearch = {
        MIN_QUERY: MIN_QUERY,
        CONTEXT: CONTEXT,
        compact: compact,
        normalizeQuery: normalizeQuery,
        isSearchable: isSearchable,
        prepareSong: prepareSong,
        searchSong: searchSong,
        search: search,
        snippet: snippet,
        splitByRange: splitByRange,
    };
})(typeof window !== 'undefined' ? window : globalThis);
