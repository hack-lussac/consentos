import { describe, expect, it } from "vitest";
import { normalizeSource, parseConnectionString } from "../../src/modules/discovery/discovery.service.js";
import { mysqlFriendly } from "../../src/modules/discovery/mysql-scanner.js";

describe("MySQL discovery source", () => {
  it("reads a mysql connection string with the MySQL default port and SSL options", () => {
    expect(parseConnectionString("mysql://reader:p%40ss@db.example.com/shop", "MYSQL")).toMatchObject({ host: "db.example.com", port: 3306, database: "shop", user: "reader", password: "p@ss", ssl: "require" });
    expect(parseConnectionString("mysql://u:p@h:3307/d?ssl-mode=DISABLED", "MYSQL")).toMatchObject({ port: 3307, ssl: "off" });
    expect(parseConnectionString("mariadb://u:p@h/d?ssl-mode=VERIFY_IDENTITY", "MYSQL")).toMatchObject({ ssl: "verify" });
  });
  it("refuses a connection string of the other kind", () => {
    expect(() => parseConnectionString("postgres://u:p@h/d", "MYSQL")).toThrow(/mysql/i);
    expect(() => parseConnectionString("mysql://u:p@h/d")).toThrow(/PostgreSQL/);
  });
  it("keeps the PostgreSQL behaviour unchanged", () => {
    expect(parseConnectionString("postgres://u:p@h/d?sslmode=verify-full")).toMatchObject({ port: 5432, ssl: "verify" });
  });
  it("builds a MySQL source: port 3306, no schemas, the password kept out of the settings", () => {
    const n = normalizeSource({ type: "MYSQL", connectionString: "mysql://reader:s3cret-test@db.example.com/shop" });
    expect(n.config).toMatchObject({ host: "db.example.com", port: 3306, database: "shop", user: "reader", schemas: [], sample: 100 });
    expect(JSON.stringify(n.config)).not.toContain("s3cret-test");
    expect(n.secret).toEqual({ password: "s3cret-test" });
    expect(n.defaultName).toBe("shop on db.example.com");
  });
  it("needs a password when the source is new", () => {
    expect(() => normalizeSource({ type: "MYSQL", host: "db.example.com", database: "shop", user: "reader" })).toThrow(/password/i);
  });
  it("turns driver errors into plain sentences without leaking details", () => {
    expect(mysqlFriendly({ code: "ER_ACCESS_DENIED_ERROR", message: "Access denied for user 'x'@'1.2.3.4' (using password: YES)" })).toBe("The database refused the user name or password.");
    expect(mysqlFriendly({ code: "ER_BAD_DB_ERROR" })).toMatch(/does not exist/);
    expect(mysqlFriendly({ code: "ECONNREFUSED" })).toMatch(/refused the connection/);
    expect(mysqlFriendly({ message: "weird internal detail host=10.0.0.5" })).not.toContain("10.0.0.5");
  });
});
