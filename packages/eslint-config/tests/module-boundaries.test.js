import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import rule from "../rules/module-boundaries.js";
import tseslint from "typescript-eslint";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const rt = new RuleTester({ languageOptions: { parser: tseslint.parser, ecmaVersion: 2022, sourceType: "module" } });
const CONSENT = "/repo/apps/api/src/modules/consent/consent.service.ts";
const DB = "/repo/apps/api/src/database/client.ts";
const COMMON = "/repo/apps/api/src/common/errors.ts";
const UNIT_TEST = "/repo/apps/api/tests/unit/auth.test.ts";

rt.run("module-boundaries", rule, {
  valid: [
    { filename: CONSENT, code: "import { x } from '../audit/index.js';" },
    { filename: CONSENT, code: "import { x } from '../audit';" },
    { filename: CONSENT, code: "import { x } from '../audit/index';" },
    { filename: CONSENT, code: "import { x } from './consent.repository.js';" },
    { filename: CONSENT, code: "import { x } from './internal/deep/thing.js';" },
    { filename: CONSENT, code: "import { x } from '../../common/errors.js';" },
    { filename: DB, code: "import { PrismaClient } from '@prisma/client';" },
    { filename: COMMON, code: "import express from 'express';" },
    { filename: DB, code: "import { PrismaClient } from './generated/client.js';" },
    { filename: DB, code: "import { PrismaPg } from '@prisma/adapter-pg';" },
    { filename: CONSENT, code: "import { withTenant } from '../../database/index.js';" },
    { filename: UNIT_TEST, code: "import { hashToken } from '../../src/modules/auth/crypto.js';" },
  ],
  invalid: [
    {
      filename: CONSENT,
      code: "import { repo } from '../audit/audit.repository.js';",
      errors: [{ messageId: "deepImport" }],
    },
    { filename: CONSENT, code: "export * from '../auth/internal/tokens.js';", errors: [{ messageId: "deepImport" }] },
    {
      filename: COMMON,
      code: "import { s } from '../modules/auth/auth.service.js';",
      errors: [{ messageId: "deepImport" }],
    },
    {
      filename: CONSENT,
      code: "const m = import('../billing/billing.repository.js');",
      errors: [{ messageId: "deepImport" }],
    },
    {
      filename: CONSENT,
      code: "import { PrismaClient } from '@prisma/client';",
      errors: [{ messageId: "prismaOutsideDb" }],
    },
    {
      filename: COMMON,
      code: "import type { Prisma } from '@prisma/client/runtime/library';",
      errors: [{ messageId: "prismaOutsideDb" }],
    },
    {
      filename: CONSENT,
      code: "import { PrismaClient } from '../../database/generated/client.js';",
      errors: [{ messageId: "prismaOutsideDb" }],
    },
    {
      filename: COMMON,
      code: "import { PrismaPg } from '@prisma/adapter-pg';",
      errors: [{ messageId: "prismaOutsideDb" }],
    },
    // tests may reach module internals, but still not raw Prisma clients
    {
      filename: UNIT_TEST,
      code: "import { PrismaClient } from '@prisma/client';",
      errors: [{ messageId: "prismaOutsideDb" }],
    },
  ],
});
