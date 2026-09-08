// index.js, inw.js 공유 공지사항 렌더링 유틸리티
//
// 공지 제목/본문은 관리자(inf-admin)가 작성하지만, 공개 페이지에서 HTML 로 실행할
// 이유가 없다. 전부 텍스트 노드로 렌더하고, 본문 속 http(s) URL 만 <a> 로 만든다.

// 부모 노드에 text 를 붙이되, http(s):// URL 부분만 <a> 로 만든다.
function appendLinkified(parent, text) {
    const re = /(https?:\/\/[^\s<]+)/g;
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
        if (m.index > last) {
            parent.appendChild(document.createTextNode(text.slice(last, m.index)));
        }
        const url = m[0];
        const a = document.createElement('a');
        a.href = url; // 정규식이 http(s):// 만 허용하므로 스킴 안전
        a.textContent = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        parent.appendChild(a);
        last = m.index + url.length;
    }
    if (last < text.length) {
        parent.appendChild(document.createTextNode(text.slice(last)));
    }
}

// container 를 비우고, 줄바꿈은 <br>, 나머지는 텍스트/링크로 채운다.
function renderNoticeBody(container, rawText) {
    container.textContent = '';
    const lines = String(rawText || '').split('\n');
    lines.forEach((line, i) => {
        appendLinkified(container, line);
        if (i < lines.length - 1) container.appendChild(document.createElement('br'));
    });
}

function createNoticeElement(notice, isImportant) {
    const wrapper = document.createElement('div');
    wrapper.className = isImportant ? 'notice-item important' : 'notice-item';

    const header = document.createElement('div');
    header.className = 'notice-header';
    const titleP = document.createElement('p');
    titleP.className = 'notice-title';
    titleP.textContent = notice.title || '';
    const dateSpan = document.createElement('span');
    dateSpan.className = 'notice-date';
    dateSpan.textContent = notice.date || '';
    header.append(titleP, dateSpan);

    const content = document.createElement('div');
    content.className = 'notice-content';
    const bodyP = document.createElement('p');
    renderNoticeBody(bodyP, notice.content);
    content.appendChild(bodyP);
    content.style.display = 'none';

    header.addEventListener('click', () => {
        if (notice.useModal) {
            openNoticeModal(notice);
        } else {
            document.querySelectorAll('.notice-content').forEach(el => {
                if (el !== content) el.style.display = 'none';
            });
            content.style.display = content.style.display === 'none' ? 'block' : 'none';
        }
    });

    wrapper.appendChild(header);
    wrapper.appendChild(content);
    return wrapper;
}

function renderNotices(notices, maxNormal = Infinity) {
    const importantArea = document.getElementById('important-area');
    const normalArea = document.getElementById('normal-area');
    importantArea.innerHTML = '';
    normalArea.innerHTML = '';

    notices.sort((a, b) => new Date(b.date) - new Date(a.date));

    const important = notices.filter(n => n.important === true);
    const normal = notices.filter(n => !n.important);

    if (important.length > 0) {
        importantArea.innerHTML = '<h3>고정 공지</h3>';
        important.forEach(n => importantArea.appendChild(createNoticeElement(n, true)));
    }

    if (normal.length > 0) {
        normalArea.innerHTML = '<h3>일반 공지</h3>';
        const list = Number.isFinite(maxNormal) ? normal.slice(0, maxNormal) : normal;
        list.forEach(n => normalArea.appendChild(createNoticeElement(n, false)));
    }
}

function openNoticeModal(notice) {
    const modal = document.querySelector('.popup-3');
    const overlay = document.querySelector('.popup-overlay');
    if (!modal || !overlay) return;

    const titleEl = modal.querySelector('.popup-title');
    const dateEl = modal.querySelector('.popup-date');
    const contentEl = modal.querySelector('.popup-content');
    if (!titleEl || !dateEl || !contentEl) {
        console.error('모달 내부 구조가 올바르지 않습니다.');
        return;
    }

    titleEl.textContent = notice.title;
    dateEl.textContent = notice.date;
    renderNoticeBody(contentEl, notice.content);
    modal.classList.add('active');
    overlay.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeNoticeModal() {
    document.querySelector('.popup-3')?.classList.remove('active');
    document.querySelector('.popup-overlay')?.classList.remove('active');
    document.body.style.overflow = '';
}

// HTML onclick="closeModal()" 호환
const closeModal = closeNoticeModal;
