import { createDb } from "../src/database/client.js";
import { PasswordHasher } from "../src/modules/auth/crypto.js";

const EMAIL = "xmxa@gmail.com";

function readSecret(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error("Run this script in an interactive terminal."));
      return;
    }

    process.stdout.write(prompt);
    let value = "";

    const cleanup = () => {
      process.stdin.removeListener("data", onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
    };

    const onData = (chunk: Buffer | string) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") {
          cleanup();
          reject(new Error("Cancelled."));
          return;
        }
        if (char === "\r" || char === "\n") {
          cleanup();
          resolve(value);
          return;
        }
        if (char === "\u007f" || char === "\b") {
          value = value.slice(0, -1);
        } else if (char >= " ") {
          value += char;
        }
      }
    };

    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", onData);
  });
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const pepperBase64 = process.env.PASSWORD_PEPPER;

  if (!databaseUrl || !pepperBase64) {
    throw new Error("DATABASE_URL or PASSWORD_PEPPER is missing.");
  }

  const pepper = Buffer.from(pepperBase64, "base64");
  if (pepper.length < 32) {
    throw new Error("PASSWORD_PEPPER is invalid.");
  }

  const hasher = new PasswordHasher(pepper);
  const db = createDb(databaseUrl, { maxConnections: 1 });

  try {
    const connection = await db.$queryRaw<
      Array<{ database: string; role: string; port: number }>
    >`SELECT current_database() AS database, current_user AS role, inet_server_port() AS port`;

    console.log("Connected to:", connection[0]);

    const configuredUrl = new URL(databaseUrl);

    if (
      connection[0]?.database !== "consentos" ||
      connection[0]?.role !== "consentos_app" ||
      connection[0]?.port !== 5432 ||
      configuredUrl.port !== "5433"
    ) {
      throw new Error("Unexpected database target. No changes made.");
    }

    const user = await db.user.findUnique({
      where: { email: EMAIL },
      select: { id: true, email: true, status: true },
    });

    if (!user || user.status !== "active") {
      throw new Error("Target account not found or not active.");
    }

    console.log(`Target account: ${user.email}`);
    console.log(`User ID: ${user.id}`);

    const password = await readSecret("Enter new password (hidden): ");
    const confirmation = await readSecret("Confirm new password (hidden): ");

    if (password !== confirmation) {
      throw new Error("Passwords do not match.");
    }

    if (password.length < 12 || password.length > 128) {
      throw new Error("Password must be between 12 and 128 characters.");
    }

    const passwordHash = await hasher.hash(password);

    if (!(await hasher.verify(passwordHash, password))) {
      throw new Error("Generated password hash verification failed.");
    }

    const now = new Date();

    const result = await db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: user.id, email: EMAIL, status: "active" },
        data: {
          passwordHash,
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });

      if (updated.count !== 1) {
        throw new Error("Account update did not affect exactly one user.");
      }

      const sessions = await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: "password_reset" },
      });

      const refreshTokens = await tx.refreshToken.updateMany({
        where: {
          session: { userId: user.id },
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      const resetTokens = await tx.authToken.updateMany({
        where: {
          userId: user.id,
          purpose: "password_reset",
          consumedAt: null,
        },
        data: { consumedAt: now },
      });

      return {
        updatedUsers: updated.count,
        revokedSessions: sessions.count,
        revokedRefreshTokens: refreshTokens.count,
        invalidatedResetTokens: resetTokens.count,
      };
    });

    const savedUser = await db.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { passwordHash: true },
    });

    if (!(await hasher.verify(savedUser.passwordHash, password))) {
      throw new Error("Post-update password verification failed.");
    }

    console.log("\nPassword update successful.");
    console.log(result);
    console.log("New password verified against the database.");
    console.log("All other user and organization records were left untouched.");
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error("Password reset failed:", error.message);
  process.exitCode = 1;
});
