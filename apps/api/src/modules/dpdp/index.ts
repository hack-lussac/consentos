// Public API of the India DPDP module (DPDP Act 2023, DPDP Rules 2025).
export { DpdpService, type Actor } from "./dpdp.service.js";
export { RetentionService } from "./retention.service.js";
export { GuardianService } from "./guardian.service.js";
export { ConsentManagerService, cmSign, cmVerify } from "./consent-manager.service.js";
export { DpdpProtector } from "./dpdp.crypto.js";
export { dpdpRouter, dpdpMachineRouter, dpdpPublicRouter } from "./dpdp.routes.js";
export * from "./dpdp.rules.js";
export { SiteScanService } from "./site-scan.service.js";
export { consentModeRouter } from "./consent-mode.routes.js";
