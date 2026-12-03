import nacl from 'tweetnacl';
import { SONG_TYPE_ORDER, titleSortKey, sortSongs, determineSongType } from '../lib/songUtils.js';
import { pool } from '../lib/db.js';
import { writeAdminLog } from '../lib/admin-log.js';
import { linkifyAnnouncement } from '../lib/announcementLinks.js';
import { SITE_BASE_URL } from '../lib/siteConfig.js';
import { insertKaraokeIfAbsent, KaraokeDuplicateError } from '../lib/karaokeInsert.js';

// 봇 관리자(공지/노래방 번호추가/노래방 등록 버튼 승인·기각 권한)의 Discord 사용자 ID.
// Vercel 환경변수에 따옴표나 앞뒤 공백이 섞여 들어가는 실수가 흔하므로 여기서 정리한다.
// (Discord 가 보내는 interaction.member.user.id 는 따옴표 없는 순수 숫자 문자열이다.)
const ADMIN_ID = (process.env.ADMIN_USER_ID ?? '').trim().replace(/^["']|["']$/g, '');
if (!ADMIN_ID) {
  console.warn('[discord-interactions] ADMIN_USER_ID 환경변수가 비어 있습니다. 봇 관리자 명령/버튼이 모두 거부됩니다.');
}

// 디스코드 상호작용 요청은 수 KB 수준이다. 서명을 확인하기 전에 본문을 무제한으로 메모리에 올리지 않도록 상한을 둔다.
const MAX_INTERACTION_BODY_BYTES = 256 * 1024;

function getRawBody(request, limit = MAX_INTERACTION_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let overflowed = false;
    request.on('data', chunk => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > limit) {
        // 연결을 끊지 않고 나머지 데이터는 버린다. 그래야 413 응답이 클라이언트에 전달된다.
        if (!overflowed) {
          overflowed = true;
          const error = new Error('Payload Too Large');
          error.code = 'PAYLOAD_TOO_LARGE';
          reject(error);
        }
        return;
      }
      chunks.push(buf);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function verifySignature(rawBody, signature, timestamp, publicKey) {
  try {
    const sigBytes = Buffer.from(signature, 'hex');
    const keyBytes = Buffer.from(publicKey, 'hex');
    const msg = Buffer.concat([
      Buffer.from(timestamp, 'utf8'),
      Buffer.from(rawBody, 'utf8')
    ]);
    return nacl.sign.detached.verify(msg, sigBytes, keyBytes);
  } catch {
    return false;
  }
}

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    return response.status(405).send('Method Not Allowed');
  }

  const signature = request.headers['x-signature-ed25519'];
  const timestamp = request.headers['x-signature-timestamp'];
  let rawBody;
  try {
    rawBody = await getRawBody(request);
  } catch (error) {
    if (error?.code === 'PAYLOAD_TOO_LARGE') {
      return response.status(413).json({ error: 'Payload Too Large' });
    }
    throw error;
  }

  console.log('rawBody length:', rawBody.length);
  console.log('signature:', signature?.slice(0, 20));
  console.log('DISCORD_PUBLIC_KEY set:', !!process.env.DISCORD_PUBLIC_KEY);

  if (!verifySignature(rawBody, signature, timestamp, process.env.DISCORD_PUBLIC_KEY)) {
    console.log('signature verification failed');
    return response.status(401).send('Invalid request signature');
  }

  const interaction = JSON.parse(rawBody);

  if (interaction.type === 1) {
    return response.status(200).json({ type: 1 });
  }

  if (interaction.type === 5) {
    if (interaction.data.custom_id === 'announcement_modal') {
      const rawContent = interaction.data.components[0].components[0].value;
      // "제목(https://주소)" 를 클릭 가능한 [제목](주소) 링크로 변환. 맨 URL 은 Discord 가 자동 링크한다.
      const content = linkifyAnnouncement(rawContent);
      const botToken = process.env.DISCORD_BOT_TOKEN;
      const userId = interaction.member?.user?.id ?? interaction.user?.id;

      try {
        const channelsResult = await pool.query(`SELECT channel_id FROM discord_channels`);

        if (channelsResult.rows.length === 0) {
          return response.status(200).json({
            type: 4,
            data: { content: '📭 구독 중인 채널이 없습니다.', flags: 64 }
          });
        }

        const messageBody = JSON.stringify({
          embeds: [{
            title: '📢 류현준 팬사이트 공지사항',
            description: content,
            color: 0xCCA6E8,
            footer: { text: '류현준 비공식 팬사이트' },
            timestamp: new Date().toISOString()
          }]
        });

        const sendResults = await Promise.allSettled(
          channelsResult.rows.map(row =>
            fetch(`https://discord.com/api/v10/channels/${row.channel_id}/messages`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bot ${botToken}`
              },
              body: messageBody
            }).then(async r => {
              if (!r.ok) throw new Error(await r.text());
              return row.channel_id;
            })
          )
        );

        const succeeded = sendResults.filter(r => r.status === 'fulfilled').length;
        const failed = sendResults.filter(r => r.status === 'rejected').length;

        await writeAdminLog({
          adminId: userId,
          action: 'DISCORD_NOTICE_SEND',
          targetType: 'discord',
          details: { succeeded, failed, channelCount: channelsResult.rows.length },
          status: succeeded === 0 && failed > 0 ? 'failed' : 'success',
        });

        return response.status(200).json({
          type: 4,
          data: {
            content: `✅ 공지 전송 완료 — ${succeeded}개 채널 성공${failed > 0 ? `, ${failed}개 실패` : ''}`,
            flags: 64
          }
        });
      } catch (err) {
        console.error('공지사항 모달 오류:', err);
        await writeAdminLog({
          adminId: userId,
          action: 'DISCORD_NOTICE_SEND',
          targetType: 'discord',
          status: 'failed',
          details: { error: err.message },
        });
        return response.status(200).json({
          type: 4,
          data: { content: '❌ 전송 중 오류가 발생했습니다.', flags: 64 }
        });
      }
    }
  }

  if (interaction.type === 2) {
    const { name, options } = interaction.data;
    const guildId = interaction.guild_id;
    const channelId = interaction.channel_id;
    const action = options?.[0]?.value;

    const userId = interaction.member?.user?.id ?? interaction.user?.id;

    if (name === '공지사항') {
      if (userId !== ADMIN_ID) {
        return response.status(200).json({
          type: 4,
          data: { content: '❌ 이 명령어를 사용할 권한이 없습니다.', flags: 64 }
        });
      }

      return response.status(200).json({
        type: 9,
        data: {
          custom_id: 'announcement_modal',
          title: '공지사항 전송',
          components: [{
            type: 1,
            components: [{
              type: 4,
              custom_id: 'announcement_content',
              label: '공지 내용',
              style: 2,
              placeholder: '공지 내용을 입력하세요. 예) 자세히 보기(https://example.com) → 클릭 가능한 링크로 변환',
              required: true,
              min_length: 1,
              max_length: 2000
            }]
          }]
        }
      });
    }

    if (name === '도움말') {
      return response.status(200).json({
        type: 4,
        data: {
          embeds: [{
            title: '📖 명령어 도움말',
            color: 0xCCA6E8,
            fields: [
              { name: '/현준알림 등록', value: '이 채널에 류현준 님의 오프라인 일정 알림을 등록합니다.', inline: false },
              { name: '/현준알림 취소', value: '이 채널의 알림 구독을 취소합니다.', inline: false },
              { name: '/오프라인', value: '류현준 님의 예정된 오프라인 일정을 확인합니다.', inline: false },
              { name: '/노래방 검색:제목', value: '류현준 님의 TJ 노래방 번호를 검색합니다.', inline: false }
            ],
            footer: { text: '류현준 비공식 팬사이트' }
          }],
          flags: 64
        }
      });
    }

    if (name === '오프라인') {
      try {
        const now = new Date();
        const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
        const todayStr = kst.toISOString().slice(0, 10);

        const result = await pool.query(
          `SELECT name, date_label, event_date, status FROM concert WHERE event_date >= $1 ORDER BY event_date ASC LIMIT 5`,
          [todayStr]
        );

        if (result.rows.length === 0) {
          return response.status(200).json({
            type: 4,
            data: { content: '📭 현재 예정된 오프라인 일정이 없습니다.', flags: 64 }
          });
        }

        const fields = result.rows.map(c => {
          const dateStr = c.date_label || String(c.event_date).slice(0, 10);
          const diffMs = new Date(c.event_date) - new Date(todayStr);
          const dDay = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
          const dLabel = dDay === 0 ? 'D-Day' : `D-${dDay}`;
          return {
            name: `${c.name} (${dLabel})`,
            value: `📅 ${dateStr}${c.status ? `\n🎫 ${c.status}` : ''}`,
            inline: false
          };
        });

        return response.status(200).json({
          type: 4,
          data: {
            embeds: [{
              title: '📋 류현준 오프라인 일정',
              color: 0xCCA6E8,
              fields,
              description: `[자세한 정보 보기](${SITE_BASE_URL}/html/inf.html)`,
              footer: { text: '류현준 비공식 팬사이트' },
              timestamp: new Date().toISOString()
            }]
          }
        });
      } catch (err) {
        console.error('오프라인 조회 오류:', err);
        return response.status(200).json({
          type: 4,
          data: { content: '❌ 조회 중 오류가 발생했습니다.', flags: 64 }
        });
      }
    }

    if (name === '노래방') {
      const subcommand = options?.[0];
      const subOptions = subcommand?.options ?? [];
      const getOpt = n => subOptions.find(o => o.name === n)?.value;

      if (subcommand?.name === '검색') {
        const query = getOpt('제목') || '';
        try {
          const result = await pool.query(
            `SELECT song_title, song_type, number1, number2 FROM karaoke_number WHERE song_title ILIKE $1`,
            [`%${query}%`]
          );
          const sorted = sortSongs(result.rows).slice(0, 5);

          if (sorted.length === 0) {
            return response.status(200).json({
              type: 4,
              data: { content: `❌ **"${query}"** 에 해당하는 곡을 찾지 못했습니다.`, flags: 64 }
            });
          }

          const SITE_BASE = `${SITE_BASE_URL}/html/ins.html`;
          const fields = sorted.map(song => {
            const numText = song.number2 ? `${song.number1} / ${song.number2}` : String(song.number1);
            const link = `${SITE_BASE}?num=${song.number1}`;
            const typeLabel = song.song_type.replace(/^일본 커버곡[12]$/, '일본 커버곡');
            return {
              name: song.song_title,
              value: `종류 : ${typeLabel}\n번호 : ${numText}\n[사이트에서 보기](${link})`,
              inline: false
            };
          });

          return response.status(200).json({
            type: 4,
            data: {
              embeds: [{
                title: `🎤 노래방 검색 결과 — "${query}"`,
                color: 0xCCA6E8,
                fields,
                footer: { text: '류현준 비공식 팬사이트' }
              }]
            }
          });
        } catch (err) {
          console.error('노래방 검색 오류:', err);
          return response.status(200).json({
            type: 4,
            data: { content: '❌ 검색 중 오류가 발생했습니다.', flags: 64 }
          });
        }
      }

      if (subcommand?.name === '번호추가') {
        if (userId !== ADMIN_ID) {
          return response.status(200).json({
            type: 4,
            data: { content: '❌ 이 명령어를 사용할 권한이 없습니다.', flags: 64 }
          });
        }

        const songTitle = getOpt('곡제목');
        const number1 = getOpt('number1');
        const number2 = getOpt('number2') ?? null;
        const songType = getOpt('종류');

        if (!songTitle || !number1 || !songType) {
          return response.status(200).json({
            type: 4,
            data: { content: '❌ 필수 항목(곡제목, 번호1, 종류)이 누락되었습니다.', flags: 64 }
          });
        }

        try {
          await insertKaraokeIfAbsent({ songTitle, songType, number1, number2 });

          await writeAdminLog({
            adminId: userId,
            action: 'KARAOKE_NUMBER_CREATE',
            targetType: 'karaoke',
            targetId: songTitle,
            details: { songTitle, number1, number2, songType },
          });

          const numText = number2 ? `${number1} / ${number2}` : number1;
          return response.status(200).json({
            type: 4,
            data: {
              content: `✅ 등록 완료: \`${songTitle}\` → ${numText} (${songType})`,
              flags: 64
            }
          });
        } catch (err) {
          if (err instanceof KaraokeDuplicateError) {
            return response.status(200).json({
              type: 4,
              data: { content: `ℹ️ 이미 등록된 곡입니다: \`${songTitle}\``, flags: 64 }
            });
          }
          console.error('노래방 번호 추가 오류:', err);
          await writeAdminLog({
            adminId: userId,
            action: 'KARAOKE_NUMBER_CREATE',
            targetType: 'karaoke',
            status: 'failed',
            details: { error: err.message, songTitle },
          });
          return response.status(200).json({
            type: 4,
            data: { content: '❌ 오류가 발생했습니다. 서버 로그를 확인하세요.', flags: 64 }
          });
        }
      }
    }

    if (name === '현준알림') {
      const perms = BigInt(interaction.member?.permissions ?? '0');
      if ((perms & 8n) !== 8n) {
        return response.status(200).json({
          type: 4,
          data: { content: '❌ 서버 관리자 권한이 있는 사람만 사용할 수 있습니다.', flags: 64 }
        });
      }

      if (action === '등록') {
        try {
          await pool.query(
            `INSERT INTO discord_channels (guild_id, channel_id)
             VALUES ($1, $2)
             ON CONFLICT (guild_id) DO UPDATE SET channel_id = $2`,
            [guildId, channelId]
          );

          return response.status(200).json({
            type: 4,
            data: { content: '✅ **성공!** 앞으로 이 채널로 류현준 님의 오프라인 일정을 매일 아침 배달해 드릴게요!', flags: 64 }
          });
        } catch (err) {
          console.error('등록 오류:', err);
          return response.status(200).json({
            type: 4,
            data: { content: '❌ 등록 중 오류가 발생했습니다.', flags: 64 }
          });
        }
      }

      if (action === '취소') {
        try {
          const existing = await pool.query(
            `SELECT webhook_url FROM discord_channels WHERE guild_id = $1`, [guildId]
          );

          if (existing.rows.length === 0) {
            return response.status(200).json({
              type: 4,
              data: { content: '이 서버는 아직 알림을 등록하지 않았습니다.', flags: 64 }
            });
          }

          await pool.query(`DELETE FROM discord_channels WHERE guild_id = $1`, [guildId]);

          return response.status(200).json({
            type: 4,
            data: { content: '🔕 알림 구독을 취소했습니다.', flags: 64 }
          });
        } catch (err) {
          console.error('취소 오류:', err);
          return response.status(200).json({
            type: 4,
            data: { content: '❌ 취소 중 오류가 발생했습니다.', flags: 64 }
          });
        }
      }
    }
  }

  if (interaction.type === 3) {
    const customId = interaction.data?.custom_id ?? '';
    if (!customId.startsWith('reg:') && !customId.startsWith('rej:')) {
      return response.status(400).json({ error: 'Unknown component' });
    }

    const userId = interaction.member?.user?.id ?? interaction.user?.id;
    if (userId !== ADMIN_ID) {
      return response.status(200).json({
        type: 4,
        data: { content: '❌ 이 버튼을 사용할 권한이 없습니다.', flags: 64 }
      });
    }

    const [action, pendingIdStr] = customId.split(':', 2);
    const pendingId = parseInt(pendingIdStr, 10);

    try {
      const { rows } = await pool.query(
        'SELECT id, track_title, tj_number, nat_type, is_cover FROM pending_karaoke WHERE id = $1',
        [pendingId]
      );

      if (rows.length === 0) {
        return response.status(200).json({
          type: 4,
          data: { content: '이미 처리된 항목이야.', flags: 64 }
        });
      }

      const pending = rows[0];

      if (action === 'reg') {
        const songType = determineSongType(pending.track_title, pending.nat_type, pending.is_cover);
        try {
          await insertKaraokeIfAbsent({ songTitle: pending.track_title, songType, number1: pending.tj_number });
        } catch (error) {
          if (!(error instanceof KaraokeDuplicateError)) throw error;
          await pool.query('DELETE FROM pending_karaoke WHERE id = $1', [pendingId]);
          return response.status(200).json({
            type: 7,
            data: { content: `ℹ️ 이미 등록된 곡: \`${pending.track_title}\``, embeds: [], components: [] }
          });
        }
        await pool.query('DELETE FROM pending_karaoke WHERE id = $1', [pendingId]);

        await writeAdminLog({
          adminId: userId,
          action: 'KARAOKE_PENDING_APPROVE',
          targetType: 'karaoke',
          targetId: pendingId,
          details: { track_title: pending.track_title, tj_number: pending.tj_number },
        });

        return response.status(200).json({
          type: 7,
          data: {
            content: `✅ 등록 완료: \`${pending.track_title}\` → ${pending.tj_number} (${songType})`,
            embeds: [],
            components: []
          }
        });
      }

      if (action === 'rej') {
        // 기각 이력을 남겨 같은 매칭을 다시 알리지 않는다 (재추천 정책 B).
        // karaoke_rejected 테이블이 아직 없으면 이 INSERT 가 실패하여 기각 처리 자체가 중단된다.
        await pool.query(
          `INSERT INTO karaoke_rejected (track_title, tj_number) VALUES ($1, $2)
           ON CONFLICT (track_title, tj_number) DO NOTHING`,
          [pending.track_title, pending.tj_number]
        );
        await pool.query('DELETE FROM pending_karaoke WHERE id = $1', [pendingId]);

        await writeAdminLog({
          adminId: userId,
          action: 'KARAOKE_PENDING_REJECT',
          targetType: 'karaoke',
          targetId: pendingId,
          details: { track_title: pending.track_title },
        });

        return response.status(200).json({
          type: 7,
          data: {
            content: `❌ 기각: \`${pending.track_title}\``,
            embeds: [],
            components: []
          }
        });
      }
    } catch (err) {
      console.error('버튼 인터랙션 오류:', err);
      await writeAdminLog({
        adminId: userId,
        action: action === 'reg' ? 'KARAOKE_PENDING_APPROVE' : 'KARAOKE_PENDING_REJECT',
        targetType: 'karaoke',
        targetId: pendingId,
        status: 'failed',
        details: { error: err.message },
      });
      return response.status(200).json({
        type: 4,
        data: { content: '❌ 오류가 발생했습니다. 서버 로그를 확인하세요.', flags: 64 }
      });
    }
  }

  return response.status(400).json({ error: 'Unknown interaction' });
}
