import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "./generated/client.js";

export type Db = PrismaClient;
/** Transaction-scoped client handed to services. Has no $transaction/$connect: callers cannot escape scope. */
export type TenantTx = Prisma.TransactionClient;
export { Prisma };

export function createDb(connectionString: string, opts: { maxConnections?: number } = {}): Db {
  const adapter = new PrismaPg({ connectionString, max: opts.maxConnections ?? 10 });
  return new PrismaClient({ adapter });
}
