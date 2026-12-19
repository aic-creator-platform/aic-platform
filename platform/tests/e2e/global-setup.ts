/* Before every e2e run: empty the e2e database (local only), apply every migration, seed it, and give the seeded
   "connected" brands their stand-in Amazon tokens. The server reads the database per request, so it can start
   before or after this. */
import { execSync } from 'node:child_process';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDb } from '../../db/client';

export default async function globalSetup() {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error('E2E_DATABASE_URL (or TEST_DATABASE_URL in .env.local) is needed for the e2e suite');
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('The e2e database must be local');
  const name = new URL(url).pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const server = createDb(admin.toString(), { max: 1 });
  try {
    const found = await server.client`select 1 from pg_database where datname = ${name}`;
    if (!found.length) await server.client.unsafe('create database "' + name.replace(/"/g, '') + '"');
  } finally {
    await server.client.end();
  }
  const { db, client } = createDb(url, { max: 1 });
  try {
    await client.unsafe(
      'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;',
    );
    await migrate(db, { migrationsFolder: './db/migrations' });
  } finally {
    await client.end();
  }
  const env = { ...process.env, DATABASE_URL: url };
  execSync('npx tsx db/seed/index.ts', { env, stdio: 'inherit' });
  execSync('node db/seed/mock-amazon-tokens.mjs', { env, stdio: 'inherit' });
  // Instagram and Facebook logins, posts and views: without them the Media and Accounts screens were tested empty
  execSync('npx tsx db/seed/mock-meta.ts', { env: { ...env, META_MODE: 'mock' }, stdio: 'inherit' });
}
