import { pool } from '../lib/db.js';

async function getRanking(request, response) {
  const { type, diff } = request.query;

  try {
    await pool.query(`
      DELETE FROM quiz_ranking
      WHERE created_at < DATE_TRUNC('month', CURRENT_DATE - INTERVAL '1 month')
    `);

    let queryText = `
      SELECT
        rank() OVER (ORDER BY r.score DESC) AS rank,
        CASE
          WHEN LENGTH(r.name) > 2 THEN OVERLAY(r.name PLACING '*' FROM 2 FOR 1)
          WHEN LENGTH(r.name) = 2 THEN OVERLAY(r.name PLACING '*' FROM 2 FOR 1)
          ELSE r.name
        END AS name,
        r.score
      FROM "quiz_ranking" r
      JOIN "difficulty" d ON r.difficulty_id = d.id
      WHERE d.db_value = $1
    `;

    if (type === 'last') {
      queryText += ` AND r.created_at >= DATE_TRUNC('month', CURRENT_DATE - INTERVAL '1 month')
                     AND r.created_at < DATE_TRUNC('month', CURRENT_DATE)`;
    } else {
      queryText += ` AND r.created_at >= DATE_TRUNC('month', CURRENT_DATE)`;
    }

    queryText += ` ORDER BY r.score DESC, r.created_at DESC LIMIT 10`;

    const result = await pool.query(queryText, [diff]);
    return response.status(200).json(result.rows);
  } catch (error) {
    return response.status(500).json({ error: error.message });
  }
}

// 미니게임 점수 등록은 무인증이라, 저장 전에 입력을 엄격히 검증한다.
const RANK_NAME_MAX = 20;
const RANK_SCORE_MAX = 100000; // 실제 만점보다 훨씬 크게 잡되, int 오버플로우/황당한 값은 차단

function validateRankingInput(name, score) {
  if (typeof name !== 'string') return '닉네임이 필요합니다.';
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > RANK_NAME_MAX) {
    return `닉네임은 1~${RANK_NAME_MAX}자여야 합니다.`;
  }
  const parsedScore = Number(score);
  if (!Number.isInteger(parsedScore) || parsedScore < 0 || parsedScore > RANK_SCORE_MAX) {
    return '올바르지 않은 점수입니다.';
  }
  return null;
}

async function postRanking(request, response) {
  try {
    const { name, score, difficulty } = typeof request.body === 'string'
      ? JSON.parse(request.body)
      : (request.body || {});

    const invalid = validateRankingInput(name, score);
    if (invalid) return response.status(400).json({ error: invalid });

    const trimmedName = name.trim();
    const parsedScore = Number(score);

    const diffRes = await pool.query('SELECT id FROM "difficulty" WHERE db_value = $1', [difficulty]);
    if (diffRes.rows.length === 0) {
      return response.status(400).json({ error: '올바르지 않은 난이도입니다.' });
    }
    const diffId = diffRes.rows[0].id;

    const checkUser = await pool.query(
      `SELECT id, score FROM "quiz_ranking"
       WHERE name = $1 AND difficulty_id = $2
       AND created_at >= DATE_TRUNC('month', CURRENT_DATE)`,
      [trimmedName, diffId]
    );

    if (checkUser.rows.length > 0) {
      if (parsedScore > Number(checkUser.rows[0].score)) {
        await pool.query(
          'UPDATE "quiz_ranking" SET score = $1, created_at = NOW() WHERE id = $2',
          [parsedScore, checkUser.rows[0].id]
        );
        return response.status(200).json({ message: `${difficulty} 모드 최고 기록 경신! ✨` });
      }
      return response.status(200).json({ message: '기존 점수가 더 높습니다. 기록이 유지됩니다. 🍒' });
    } else {
      await pool.query(
        'INSERT INTO "quiz_ranking" (name, score, difficulty_id, created_at) VALUES ($1, $2, $3, NOW())',
        [trimmedName, parsedScore, diffId]
      );
      return response.status(200).json({ message: '랭킹 등록 완료! 🏆' });
    }
  } catch (error) {
    console.error('DB 에러:', error);
    return response.status(500).json({ error: error.message });
  }
}

export default async function handler(request, response) {
  if (request.method === 'GET') return getRanking(request, response);
  if (request.method === 'POST') return postRanking(request, response);
  return response.status(405).send('Method Not Allowed');
}
