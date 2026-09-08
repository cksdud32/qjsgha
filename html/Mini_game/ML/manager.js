// 탭 전환 로직
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const tabName = btn.getAttribute('data-tab');

    // 탭 버튼 활성화
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');

    // 탭 콘텐츠 표시
    document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));
    const targetTab = document.getElementById(tabName);
    if (targetTab) {
      targetTab.classList.add('active');

      // 탭별 데이터 로드
      if (tabName === 'suggestions') {
        loadSuggestions();
      } else if (tabName === 'edit-problem') {
        console.log('Switching to edit-problem tab');
        loadEditProblems();
      } else if (tabName === 'ranking') {
        loadRanking();
      } else if (tabName === 'admin-logs') {
        loadAdminLogs();
      }
    }
  });
});

// 헬퍼: 변경성 관리자 요청에 실어 보낼 인증정보.
// username 과, 로그인 시 저장해 둔 비밀번호 SHA-256 해시(adminPwHash)를 보낸다.
// 서버(api/admin.js requireQuizAdmin)가 이 값을 "AdminUsers" 와 대조해 검증하고,
// 검증된 username 만 감사 로그에 남긴다. 비밀번호 원문은 저장하지도 보내지도 않는다.
// 로그인 상태가 아니면 두 값 모두 undefined 라서 JSON 에서 빠지고 서버가 401 로 거부한다.
function getAdminAuth() {
  return {
    username: sessionStorage.getItem('adminUsername') || undefined,
    password: sessionStorage.getItem('adminPwHash') || undefined,
  };
}

// HTTP 헤더 값은 ISO-8859-1 만 허용되므로, 한글 등 유니코드가 섞일 수 있는 자격증명은
// UTF-8 -> base64url 로 인코딩해 보낸다. 서버(lib/admin-auth.js)는
// X-Admin-Credentials-Encoding: base64url-utf8 표식을 보고 디코딩한다.
function encodeCred(value) {
  const bytes = new TextEncoder().encode(String(value));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// 조회(GET) 요청용: 인증정보를 URL 이 아니라 헤더로, base64url(UTF-8) 로 보낸다.
// 서버(lib/admin-auth.js requireAdmin)가 X-Admin-Username / X-Admin-Password-Hash 를 검증한다.
function adminAuthHeaders() {
  const username = sessionStorage.getItem('adminUsername');
  const passwordHash = sessionStorage.getItem('adminPwHash');
  return username && passwordHash
    ? {
        'X-Admin-Credentials-Encoding': 'base64url-utf8',
        'X-Admin-Username': encodeCred(username),
        'X-Admin-Password-Hash': encodeCred(passwordHash),
      }
    : {};
}

// 헬퍼: 상태 메시지 표시
function showStatus(elementId, message, type = 'success') {
  const statusEl = document.getElementById(elementId);
  if (statusEl) {
    statusEl.textContent = message;
    statusEl.className = `status-msg show ${type}`;
    setTimeout(() => {
      statusEl.classList.remove('show');
    }, 4000);
  }
}

// ==================== 건의사항 검토 ====================
// 건의사항은 무인증 POST /api/quiz 로 들어오는 사용자 입력이다.
// HTML 문자열 조합/인라인 onclick 대신 DOM API + textContent + 이벤트 위임으로만 렌더해
// 저장형 XSS(건의 텍스트가 onclick 속성 안에서 실행되던 문제)를 없앤다.
let suggestionsById = {};

function makeSuggBtn(cls, label, action) {
  const b = document.createElement('button');
  b.className = `btn ${cls}`;
  b.textContent = label;
  b.dataset.suggAction = action;
  return b;
}

async function loadSuggestions() {
  const container = document.getElementById('suggestionsList');
  container.textContent = '로딩 중...';

  // 컨테이너 하나에만 위임 리스너를 건다(중복 방지).
  if (!container.dataset.delegated) {
    container.dataset.delegated = '1';
    container.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-sugg-action]');
      if (!btn) return;
      const item = btn.closest('.list-item');
      const id = Number(item?.dataset.suggestionId);
      if (!Number.isInteger(id)) return;
      const action = btn.dataset.suggAction;
      if (action === 'approve') approveSuggestion(id);
      else if (action === 'reject') rejectSuggestion(id);
      else if (action === 'edit') editSuggestedProblem(id, item);
      else if (action === 'save-edit') saveSuggestedProblemEditInline(id);
      else if (action === 'cancel-edit') loadSuggestions();
    });
  }

  try {
    const response = await fetch('/api/admin?action=get-suggestions', { headers: adminAuthHeaders() });
    if (!response.ok) throw new Error('건의사항을 불러올 수 없습니다.');

    const suggestions = await response.json();
    container.textContent = '';
    suggestionsById = {};

    if (!suggestions || suggestions.length === 0) {
      container.textContent = '건의된 문제가 없습니다.';
      return;
    }

    suggestions.forEach(suggestion => {
      suggestionsById[suggestion.id] = suggestion;

      const div = document.createElement('div');
      div.className = 'list-item';
      div.dataset.suggestionId = String(suggestion.id);

      const header = document.createElement('div');
      header.className = 'list-item-header';
      const headerInner = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'list-item-title';
      title.textContent = suggestion.question_text || '제목 없음';
      const meta = document.createElement('div');
      meta.className = 'list-item-meta';
      meta.textContent = `건의자: ${suggestion.name || '익명'} | 난이도: ${suggestion.level_name || '-'}`;
      headerInner.append(title, meta);
      header.append(headerInner);

      const content = document.createElement('div');
      content.className = 'list-item-content';
      const answers = [suggestion.answer, suggestion.question_text2, suggestion.question_text3]
        .filter(a => a && a.trim()).map(a => a.trim()).join(' // ');
      const strong = document.createElement('strong');
      strong.textContent = '정답: ';
      content.append(strong, document.createTextNode(answers || '-'));

      const actions = document.createElement('div');
      actions.className = 'list-item-actions';
      actions.append(
        makeSuggBtn('btn-success', '✓ 승인', 'approve'),
        makeSuggBtn('btn-warning', '✎ 수정', 'edit'),
        makeSuggBtn('btn-danger', '✕ 기각', 'reject'),
      );

      div.append(header, content, actions);
      container.appendChild(div);
    });
  } catch (error) {
    console.error('건의사항 로드 오류:', error);
    container.textContent = '오류 발생: ' + error.message;
  }
}

async function approveSuggestion(suggestionId) {
  try {
    const response = await fetch('/api/admin?action=approve-suggestion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ suggestionId, ...getAdminAuth() })
    });

    if (!response.ok) throw new Error('승인에 실패했습니다.');

    showStatus('suggestionsList', '문제가 승인되어 추가되었습니다.', 'success');
    loadSuggestions();
  } catch (error) {
    showStatus('suggestionsList', error.message, 'error');
  }
}

async function rejectSuggestion(suggestionId) {
  if (!confirm('정말로 기각하시겠습니까?')) return;

  try {
    const response = await fetch('/api/admin?action=reject-suggestion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ suggestionId, ...getAdminAuth() })
    });

    if (!response.ok) throw new Error('기각에 실패했습니다.');

    showStatus('suggestionsList', '건의사항이 기각되었습니다.', 'success');
    loadSuggestions();
  } catch (error) {
    showStatus('suggestionsList', error.message, 'error');
  }
}

async function editSuggestedProblem(suggestionId, itemDiv) {
  const s = suggestionsById[suggestionId];
  if (!s || !itemDiv) return;

  const INPUT_STYLE = 'width:100%;padding:8px;border-radius:6px;border:1px solid #60a5fa;background:rgba(15,23,42,0.8);color:#f8fafc;margin-top:8px;';
  const br = () => document.createElement('br');

  itemDiv.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'list-item-header';
  const hInner = document.createElement('div');
  const hTitle = document.createElement('div');
  hTitle.className = 'list-item-title';
  hTitle.textContent = '제안 문제 수정';
  hInner.append(hTitle);
  header.append(hInner);

  const content = document.createElement('div');
  content.className = 'list-item-content';

  const qLabel = document.createElement('strong');
  qLabel.textContent = '문제:';
  const q = document.createElement('textarea');
  q.id = `edit-sugg-inline-q-${suggestionId}`;
  q.style.cssText = 'width:100%;min-height:80px;margin-top:8px;padding:8px;border-radius:6px;border:1px solid #60a5fa;background:rgba(15,23,42,0.8);color:#f8fafc;';
  q.value = s.question_text || ''; // value 로 넣으므로 HTML 로 해석되지 않음
  content.append(qLabel, br(), q, br(), br());

  const answerField = (suffix, labelText, val) => {
    const l = document.createElement('strong');
    l.textContent = labelText;
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.id = `edit-sugg-inline-${suffix}-${suggestionId}`;
    inp.style.cssText = INPUT_STYLE;
    inp.value = val || '';
    content.append(l, br(), inp, br(), br());
  };
  answerField('a', '수정된 정답 1:', s.answer);
  answerField('a2', '수정된 추가 정답 2:', s.question_text2);
  answerField('a3', '수정된 추가 정답 3:', s.question_text3);

  const diffLabel = document.createElement('strong');
  diffLabel.textContent = '난이도:';
  const diff = document.createElement('select');
  diff.id = `edit-sugg-inline-diff-${suggestionId}`;
  diff.style.cssText = INPUT_STYLE;
  [['1', '쉬움'], ['2', '보통'], ['3', '어려움'], ['4', '하드코어']].forEach(([v, t]) => {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = t;
    if (String(s.difficulty_id) === v) o.selected = true;
    diff.append(o);
  });
  content.append(diffLabel, br(), diff);

  const actions = document.createElement('div');
  actions.className = 'list-item-actions';
  actions.append(
    makeSuggBtn('btn-primary', '✓ 수정후 추가', 'save-edit'),
    makeSuggBtn('btn-secondary', '✕ 취소', 'cancel-edit'),
  );

  itemDiv.append(header, content, actions);
}

async function saveSuggestedProblemEditInline(suggestionId) {
  const questionEl = document.getElementById(`edit-sugg-inline-q-${suggestionId}`);
  const answerEl = document.getElementById(`edit-sugg-inline-a-${suggestionId}`);
  const answer2El = document.getElementById(`edit-sugg-inline-a2-${suggestionId}`);
  const answer3El = document.getElementById(`edit-sugg-inline-a3-${suggestionId}`);
  const diffEl = document.getElementById(`edit-sugg-inline-diff-${suggestionId}`);

  const questionText = questionEl?.value.trim();
  const answer = answerEl?.value.trim();
  const answer2 = answer2El?.value.trim() || null;
  const answer3 = answer3El?.value.trim() || null;
  const difficulty = diffEl?.value;

  if (!questionText || !answer || !difficulty) {
    alert('문제, 첫 번째 정답, 난이도를 모두 입력해주세요.');
    return;
  }

  try {
    const response = await fetch('/api/admin?action=add-problem-from-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question_text: questionText,
        answer: answer,
        question_text2: answer2,
        question_text3: answer3,
        difficulty_id: parseInt(difficulty),
        suggestionId: suggestionId,
        ...getAdminAuth()
      })
    });

    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '저장에 실패했습니다.');

    alert('문제가 추가되었습니다.');
    loadSuggestions();
  } catch (error) {
    alert('오류: ' + error.message);
  }
}

// ==================== 문제 추가 ====================
document.getElementById('addProblemForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();

  const questionText = document.getElementById('newQuestionText').value.trim();
  const answer = document.getElementById('newAnswer').value.trim();
  const answer2 = document.getElementById('newAnswer2').value.trim();
  const answer3 = document.getElementById('newAnswer3').value.trim();
  const difficulty = document.getElementById('newDifficulty').value;

  if (!questionText || !answer || !difficulty) {
    showStatus('addProblemStatus', '문제, 첫 번째 정답, 난이도는 필수입니다.', 'error');
    return;
  }

  try {
    const response = await fetch('/api/admin?action=add-problem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question_text: questionText,
        answer: answer,
        question_text2: answer2 || null,
        question_text3: answer3 || null,
        difficulty: difficulty,
        ...getAdminAuth()
      })
    });

    const result = await response.json();

    if (!response.ok) throw new Error(result.error || '문제 추가에 실패했습니다.');

    showStatus('addProblemStatus', '문제가 추가되었습니다.', 'success');
    document.getElementById('addProblemForm').reset();
  } catch (error) {
    showStatus('addProblemStatus', error.message, 'error');
  }
});

// ==================== 문제 수정 ====================
async function loadEditProblems() {
  console.log('loadEditProblems called');

  // 기본으로 기존 문제 로드
  loadExistingProblems();
}

async function loadExistingProblems(page = 1) {
  const difficultySelect = document.getElementById('existingDifficulty');
  const difficulty = difficultySelect?.value || '';
  const container = document.getElementById('existingProblemList');
  container.innerHTML = '<p class="loading">로딩 중...</p>';

  console.log('Loading existing problems for difficulty:', difficulty, 'page:', page);

  try {
    const url = difficulty
      ? `/api/admin?action=get-all-problems&difficulty=${difficulty}&page=${page}`
      : `/api/admin?action=get-all-problems&page=${page}`;

    const response = await fetch(url, { headers: adminAuthHeaders() });
    console.log('API response status:', response.status);

    if (!response.ok) {
      const errorText = await response.text();
      console.error('API error response:', errorText);
      throw new Error('문제를 불러올 수 없습니다.');
    }

    const data = await response.json();
    const problems = data.problems;
    const hasMore = data.hasMore;

    console.log('Received problems:', problems.length, 'hasMore:', hasMore);

    container.innerHTML = '';

    if (!problems || problems.length === 0) {
      container.innerHTML = '<p class="loading">문제가 없습니다.</p>';
      return;
    }

    problems.forEach(problem => {
      const div = document.createElement('div');
      const extraAnswer2 = `<br><strong>추가 정답 2:</strong><br><input id="edit-a2-${problem.id}" type="text" value="${escapeHtml(problem.question_text2 || '')}" style="width:100%;padding:8px;border-radius:6px;border:1px solid #60a5fa;background:rgba(15,23,42,0.8);color:#f8fafc;margin-top:8px;">`;
      const extraAnswer3 = `<br><strong>추가 정답 3:</strong><br><input id="edit-a3-${problem.id}" type="text" value="${escapeHtml(problem.question_text3 || '')}" style="width:100%;padding:8px;border-radius:6px;border:1px solid #60a5fa;background:rgba(15,23,42,0.8);color:#f8fafc;margin-top:8px;">`;
      div.className = 'list-item';
      div.innerHTML = `
        <div class="list-item-header">
          <div>
            <div class="list-item-title">ID: ${problem.id}</div>
            <div class="list-item-meta">난이도: ${problem.difficulty || '-'}</div>
          </div>
        </div>
        <div class="list-item-content">
          <strong>문제:</strong><br>
          <textarea id="edit-q-${problem.id}" style="width:100%;min-height:80px;margin-top:8px;padding:8px;border-radius:6px;border:1px solid #60a5fa;background:rgba(15,23,42,0.8);color:#f8fafc;">${escapeHtml(problem.question_text || '')}</textarea><br><br>
          <strong>정답:</strong><br>
          <input id="edit-a-${problem.id}" type="text" value="${escapeHtml(problem.answer || '')}" style="width:100%;padding:8px;border-radius:6px;border:1px solid #60a5fa;background:rgba(15,23,42,0.8);color:#f8fafc;margin-top:8px;"><br><br>
          ${extraAnswer2}
          ${extraAnswer3}
          <strong>난이도:</strong><br>
          <select id="edit-d-${problem.id}" style="width:100%;padding:8px;border-radius:6px;border:1px solid #60a5fa;background:rgba(15,23,42,0.8);color:#f8fafc;margin-top:8px;">
            <option value="1" ${problem.difficulty_id == 1 ? 'selected' : ''}>쉬움</option>
            <option value="2" ${problem.difficulty_id == 2 ? 'selected' : ''}>보통</option>
            <option value="3" ${problem.difficulty_id == 3 ? 'selected' : ''}>어려움</option>
            <option value="4" ${problem.difficulty_id == 4 ? 'selected' : ''}>하드코어</option>
          </select>
        </div>
        <div class="list-item-actions">
          <button class="btn btn-primary" onclick="updateProblem(${problem.id})">저장</button>
          <button class="btn btn-danger" onclick="deleteProblem(${problem.id})">삭제</button>
        </div>
      `;
      container.appendChild(div);
    });

    // 페이지네이션 버튼 추가
    if (hasMore || page > 1) {
      const paginationDiv = document.createElement('div');
      paginationDiv.style.cssText = 'text-align: center; margin-top: 20px; padding: 10px;';
      
      if (page > 1) {
        const prevBtn = document.createElement('button');
        prevBtn.className = 'btn btn-secondary';
        prevBtn.textContent = '이전';
        prevBtn.onclick = () => loadExistingProblems(page - 1);
        prevBtn.style.marginRight = '10px';
        paginationDiv.appendChild(prevBtn);
      }
      
      if (hasMore) {
        const nextBtn = document.createElement('button');
        nextBtn.className = 'btn btn-secondary';
        nextBtn.textContent = '다음';
        nextBtn.onclick = () => loadExistingProblems(page + 1);
        paginationDiv.appendChild(nextBtn);
      }
      
      container.appendChild(paginationDiv);
    }
  } catch (error) {
    console.error('기존 문제 로드 오류:', error);
    container.innerHTML = '<p class="loading">오류 발생: ' + error.message + '</p>';
  }
}

async function updateProblem(problemId) {
  const questionEl = document.getElementById(`edit-q-${problemId}`);
  const answerEl = document.getElementById(`edit-a-${problemId}`);
  const answer2El = document.getElementById(`edit-a2-${problemId}`);
  const answer3El = document.getElementById(`edit-a3-${problemId}`);
  const difficultyEl = document.getElementById(`edit-d-${problemId}`);

  if (!questionEl || !answerEl || !difficultyEl) {
    alert('입력 필드를 찾을 수 없습니다.');
    return;
  }

  const question = questionEl.value.trim();
  const answer = answerEl.value.trim();
  const answer2 = answer2El?.value.trim() || null;
  const answer3 = answer3El?.value.trim() || null;
  const difficulty = difficultyEl.value;

  if (!question || !answer || !difficulty) {
    alert('문제, 첫 번째 정답, 난이도를 모두 입력해주세요.');
    return;
  }

  try {
    const response = await fetch('/api/admin?action=update-problem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemId,
        question_text: question,
        answer: answer,
        question_text2: answer2,
        question_text3: answer3,
        difficulty_id: parseInt(difficulty),
        ...getAdminAuth()
      })
    });

    const result = await response.json();

    if (!response.ok) throw new Error(result.error || '수정에 실패했습니다.');

    alert('문제가 수정되었습니다.');
    loadExistingProblems();
  } catch (error) {
    alert('오류: ' + error.message);
  }
}

async function deleteProblem(problemId) {
  if (!confirm('정말로 이 문제를 삭제하시겠습니까?')) return;

  try {
    const response = await fetch('/api/admin?action=delete-problem', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problemId, ...getAdminAuth() })
    });

    const result = await response.json();

    if (!response.ok) throw new Error(result.error || '삭제에 실패했습니다.');

    alert('문제가 삭제되었습니다.');
    loadExistingProblems();
  } catch (error) {
    alert('오류: ' + error.message);
  }
}

// 기존 난이도 필터
document.getElementById('existingDifficulty')?.addEventListener('change', (e) => {
  console.log('Difficulty changed to:', e.target.value);
  loadExistingProblems(1); // 첫 페이지부터 로드
});

// ==================== 랭킹 관리 ====================
async function loadRanking(page = 1) {
  const difficulty = document.getElementById('rankingDifficulty').value;
  const container = document.getElementById('rankingList');
  container.innerHTML = '<p class="loading">로딩 중...</p>';

  try {
    const response = await fetch(`/api/admin?action=get-admin-ranking&difficulty=${difficulty}&page=${page}`, { headers: adminAuthHeaders() });
    if (!response.ok) throw new Error('랭킹을 불러올 수 없습니다.');

    const data = await response.json();
    const rankings = data.rankings;
    const hasMore = data.hasMore;

    container.innerHTML = '';

    if (!rankings || rankings.length === 0) {
      container.innerHTML = '<p class="loading">랭킹이 없습니다.</p>';
      return;
    }

    rankings.forEach((ranking, index) => {
      const div = document.createElement('div');
      div.className = 'list-item';
      div.innerHTML = `
        <div class="list-item-header">
          <div>
            <div class="list-item-title">${(page - 1) * 10 + index + 1}. ${escapeHtml(ranking.name)}</div>
            <div class="list-item-meta">점수: ${ranking.score}점 | 등록: ${new Date(ranking.created_at).toLocaleDateString('ko-KR')}</div>
          </div>
        </div>
        <div class="list-item-actions">
          <button class="btn btn-danger" onclick="deleteRanking(${ranking.id})">삭제</button>
        </div>
      `;
      container.appendChild(div);
    });

    // 페이지네이션 버튼 추가
    if (hasMore || page > 1) {
      const paginationDiv = document.createElement('div');
      paginationDiv.style.cssText = 'text-align: center; margin-top: 20px; padding: 10px;';
      
      if (page > 1) {
        const prevBtn = document.createElement('button');
        prevBtn.className = 'btn btn-secondary';
        prevBtn.textContent = '이전';
        prevBtn.onclick = () => loadRanking(page - 1);
        prevBtn.style.marginRight = '10px';
        paginationDiv.appendChild(prevBtn);
      }
      
      if (hasMore) {
        const nextBtn = document.createElement('button');
        nextBtn.className = 'btn btn-secondary';
        nextBtn.textContent = '다음';
        nextBtn.onclick = () => loadRanking(page + 1);
        paginationDiv.appendChild(nextBtn);
      }
      
      container.appendChild(paginationDiv);
    }

    // 이번 달 전체 삭제 버튼 추가 (첫 페이지에만)
    if (page === 1) {
      const bulkDeleteDiv = document.createElement('div');
      bulkDeleteDiv.style.cssText = 'text-align: center; margin-top: 20px; padding: 10px;';
      bulkDeleteDiv.innerHTML = `
        <button class="btn btn-danger" onclick="deleteAllRankingForCurrentMonth()" style="background: #dc2626; color: white; padding: 10px 20px; border: none; border-radius: 6px; cursor: pointer;">
          이번 달 랭킹 전체 삭제
        </button>
      `;
      container.appendChild(bulkDeleteDiv);
    }
  } catch (error) {
    console.error('랭킹 로드 오류:', error);
    container.innerHTML = '<p class="loading">오류 발생: ' + error.message + '</p>';
  }
}

async function deleteRanking(rankingId) {
  if (!confirm('정말로 이 랭킹을 삭제하시겠습니까?')) return;

  try {
    const response = await fetch('/api/admin?action=delete-ranking', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rankingId, ...getAdminAuth() })
    });

    const result = await response.json();

    if (!response.ok) throw new Error(result.error || '삭제에 실패했습니다.');

    alert('랭킹이 삭제되었습니다.');
    loadRanking();
  } catch (error) {
    alert('오류: ' + error.message);
  }
}

async function deleteAllRankingForCurrentMonth() {
  const difficulty = document.getElementById('rankingDifficulty').value;
  if (!confirm('정말로 이번 달의 모든 랭킹을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.')) return;

  try {
    const response = await fetch('/api/admin?action=delete-all-ranking-current-month', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ difficulty, ...getAdminAuth() })
    });

    const result = await response.json();

    if (!response.ok) throw new Error(result.error || '삭제에 실패했습니다.');

    alert(`이번 달 랭킹 ${result.deletedCount}개가 삭제되었습니다.`);
    loadRanking(1);
  } catch (error) {
    alert('오류: ' + error.message);
  }
}

// 랭킹 필터 변경 시 재로드
document.getElementById('rankingDifficulty')?.addEventListener('change', () => loadRanking(1)); // 첫 페이지부터 로드

// ==================== 관리자 로그 ====================
const ACTION_LABELS = {
  QUIZ_SUGGESTION_APPROVE: '퀴즈 건의 승인',
  QUIZ_SUGGESTION_REJECT: '퀴즈 건의 기각',
  QUIZ_CREATE: '퀴즈 추가',
  QUIZ_UPDATE: '퀴즈 수정',
  QUIZ_DELETE: '퀴즈 삭제',
  QUIZ_RANKING_DELETE: '랭킹 삭제',
  QUIZ_RANKING_DELETE_ALL: '랭킹 전체 삭제',
  CONCERT_CREATE: '콘서트 추가',
  CONCERT_UPDATE: '콘서트 수정',
  CONCERT_DELETE: '콘서트 삭제',
  GOODS_CREATE: '굿즈 추가',
  GOODS_UPDATE: '굿즈 수정',
  GOODS_DELETE: '굿즈 삭제',
  NOTICE_CREATE: '공지 추가',
  NOTICE_UPDATE: '공지 수정',
  NOTICE_DELETE: '공지 삭제',
  CONFIG_UPDATE: '설정 변경',
  WAITING_CREATE: '대기그룹 추가',
  WAITING_UPDATE: '대기그룹 수정',
  WAITING_DELETE: '대기그룹 삭제',
  DISCORD_NOTICE_SEND: '디스코드 공지 전송',
  DISCORD_NOTIFY_CONCERT: '디스코드 일정 알림',
  DISCORD_NOTIFY_KARAOKE_PENDING: '디스코드 노래방 알림',
  KARAOKE_NUMBER_CREATE: '노래방 번호 추가',
  KARAOKE_PENDING_APPROVE: '노래방 등록요청 승인',
  KARAOKE_PENDING_REJECT: '노래방 등록요청 기각',
};

async function loadAdminLogs(page = 1) {
  const container = document.getElementById('adminLogsList');
  container.innerHTML = '<p class="loading">로딩 중...</p>';

  const username = sessionStorage.getItem('adminUsername');
  const pwHash = sessionStorage.getItem('adminPwHash');
  if (!username || !pwHash) {
    container.innerHTML = '<p class="loading">로그를 보려면 다시 로그인해주세요.</p>';
    return;
  }

  const action = document.getElementById('logActionFilter')?.value || '';
  const status = document.getElementById('logStatusFilter')?.value || '';

  // 인증정보는 헤더로만. URL query 에는 라우팅(action)과 필터/페이지 정보만.
  // 로그 action 컬럼 필터는 라우팅 파라미터와 겹치지 않도록 logAction 으로 보낸다.
  const params = new URLSearchParams({ action: 'get-admin-logs', page: String(page), limit: '50' });
  if (action) params.set('logAction', action);
  if (status) params.set('status', status);

  try {
    const response = await fetch(`/api/admin?${params.toString()}`, {
      headers: adminAuthHeaders(),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || '로그를 불러올 수 없습니다.');
    }

    const data = await response.json();
    const logs = data.logs || [];
    const hasMore = data.hasMore;

    container.innerHTML = '';

    if (logs.length === 0) {
      container.innerHTML = '<p class="loading">로그가 없습니다.</p>';
      return;
    }

    logs.forEach(log => {
      const div = document.createElement('div');
      div.className = 'list-item';
      const time = new Date(log.created_at).toLocaleString('ko-KR');
      const label = ACTION_LABELS[log.action] || log.action;
      const target = log.target_type ? `${log.target_type}${log.target_id ? ' #' + log.target_id : ''}` : '-';
      const statusLabel = log.status === 'failed' ? '❌ 실패' : '✅ 성공';
      const detailsText = log.details ? JSON.stringify(log.details) : '';
      const detailsShort = detailsText.length > 80 ? detailsText.slice(0, 80) + '…' : detailsText;

      div.innerHTML = `
        <div class="list-item-header">
          <div>
            <div class="list-item-title">${escapeHtml(label)}</div>
            <div class="list-item-meta">${escapeHtml(time)} | 관리자: ${escapeHtml(log.admin_id)} | 대상: ${escapeHtml(target)} | ${statusLabel}</div>
          </div>
        </div>
        ${detailsText ? `<div class="list-item-content">
          <span class="log-details-short">${escapeHtml(detailsShort)}</span>
          ${detailsText.length > 80 ? `<button class="btn btn-secondary log-details-toggle" type="button">전체 보기</button>
          <pre class="log-details-full" style="display:none;white-space:pre-wrap;word-break:break-all;margin-top:8px;">${escapeHtml(detailsText)}</pre>` : ''}
        </div>` : ''}
      `;

      const toggleBtn = div.querySelector('.log-details-toggle');
      if (toggleBtn) {
        toggleBtn.addEventListener('click', () => {
          const full = div.querySelector('.log-details-full');
          const short = div.querySelector('.log-details-short');
          const showing = full.style.display !== 'none';
          full.style.display = showing ? 'none' : 'block';
          short.style.display = showing ? 'inline' : 'none';
          toggleBtn.textContent = showing ? '전체 보기' : '접기';
        });
      }

      container.appendChild(div);
    });

    if (hasMore || page > 1) {
      const paginationDiv = document.createElement('div');
      paginationDiv.style.cssText = 'text-align: center; margin-top: 20px; padding: 10px;';

      if (page > 1) {
        const prevBtn = document.createElement('button');
        prevBtn.className = 'btn btn-secondary';
        prevBtn.textContent = '이전';
        prevBtn.onclick = () => loadAdminLogs(page - 1);
        prevBtn.style.marginRight = '10px';
        paginationDiv.appendChild(prevBtn);
      }

      if (hasMore) {
        const nextBtn = document.createElement('button');
        nextBtn.className = 'btn btn-secondary';
        nextBtn.textContent = '다음';
        nextBtn.onclick = () => loadAdminLogs(page + 1);
        paginationDiv.appendChild(nextBtn);
      }

      container.appendChild(paginationDiv);
    }
  } catch (error) {
    console.error('관리자 로그 로드 오류:', error);
    container.innerHTML = '<p class="loading">오류 발생: ' + error.message + '</p>';
  }
}

document.getElementById('logActionFilter')?.addEventListener('change', () => loadAdminLogs(1));
document.getElementById('logStatusFilter')?.addEventListener('change', () => loadAdminLogs(1));

// 유틸: XSS 방지
function escapeHtml(text) {
  if (!text) return '';
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return text.replace(/[&<>"']/g, m => map[m]);
}

// 초기 로드
window.addEventListener('DOMContentLoaded', () => {
  loadSuggestions();
});
