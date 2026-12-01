import 'dotenv/config'; // 이 줄을 맨 위에 추가하세요!
import pkg from '@prisma/client';
import { assertLocalDatabaseUrl } from '../lib/localGuard.js';

// 시드는 개발 DB 전용이다. 원격 DATABASE_URL 이면 연결 전에 중단한다.
assertLocalDatabaseUrl(process.env.DATABASE_URL, 'DATABASE_URL (seed)');
const { PrismaClient } = pkg;


const prisma = new PrismaClient();

async function main() {
  await prisma.messages.create({
    data: {
      name: '관리자🍒',
      content: '류현준 팬 사이트 방명록에 오신 것을 환영합니다!',
    },
  });
  console.log('초기 데이터 저장 완료! 🍒');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });