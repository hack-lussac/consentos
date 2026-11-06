import path from "node:path";
import type { Logger } from "pino";
import type { Config } from "../../config/env.js";
import type { Db } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";
import { createConsentOsDsrIntegration } from "./dsr-consentos-adapter.js";
import { configureDsrWorkflow, EncryptedLocalStorage } from "./dsr-workflow/index.js";

/**
 * Single place that configures the DSR module, shared by the API process and the SLA worker so both
 * use identical storage, email and tenant wiring. Evidence is AES-256-GCM encrypted at rest in a
 * private directory that may not sit inside any web-served path.
 */
export function configureDsrRuntime(d: { config: Config; db: Db; email: EmailSender; logger: Logger }) {
  const storage = new EncryptedLocalStorage(d.config.dsrEvidence.directory, d.config.dsrEvidence.encryptionKeyBase64, [
    path.resolve(process.cwd(), "public"),
    path.resolve(process.cwd(), "apps/web/public"),
    path.resolve(process.cwd(), "apps/web/dist"),
  ]);
  configureDsrWorkflow(
    createConsentOsDsrIntegration({ db: d.db, storage, email: d.email, publicWebUrl: d.config.publicWebUrl, logger: d.logger }),
  );
}
