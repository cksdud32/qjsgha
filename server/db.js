import pkg from '@prisma/client';
import { isLocalAppEnv, assertLocalDatabaseUrl } from '../lib/localGuard.js';

const { PrismaClient } = pkg;

// Vercel Serverless 환경에서 함수가 재사용될 때 PrismaClient가 중복 생성되지 않도록
// 전역에 캐시해둔다. (커넥션 고갈 방지)
const globalForPrisma = globalThis;

// APP_ENV=local 에서는 Prisma 도 로컬 DATABASE_URL 만 사용해야 한다(셸 환경변수 우회 방지).
if (isLocalAppEnv()) {
  assertLocalDatabaseUrl(process.env.DATABASE_URL, 'DATABASE_URL (Prisma)');
}

export const prisma = globalForPrisma.__prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__prisma = prisma;
}
