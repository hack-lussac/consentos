/**
 * Safety guard for every integration test. Never touches your development or
 * production database: requires an explicit DSR_TEST_DATABASE_URL whose
 * database name ends in "_test" and differs from DATABASE_URL.
 */
export function testDatabaseUrl(): string | null {
  const url = process.env.DSR_TEST_DATABASE_URL;
  if (!url) return null;
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!/_test$/.test(dbName)) throw new Error(`Refusing to run: test database name "${dbName}" must end with _test`);
  if (process.env.DATABASE_URL) {
    const main = new URL(process.env.DATABASE_URL);
    const test = new URL(url);
    if (main.host === test.host && main.pathname === test.pathname)
      throw new Error('Refusing to run: DSR_TEST_DATABASE_URL points at DATABASE_URL');
  }
  return url;
}
