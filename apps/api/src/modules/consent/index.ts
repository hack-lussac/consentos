// Public API of the consent module.
import { createPrivateKey } from "node:crypto";
import type { RequestHandler, Router } from "express";
import type { Db } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { RateLimiter } from "../auth/index.js";
import type { PermissionResolver } from "../permissions/index.js";
import { consentRouter } from "./consent.routes.js";
import { ConsentService } from "./consent.service.js";
import { ReceiptSigner } from "./primitives.js";
import { publicConsentRouter } from "./public.routes.js";

export { ConsentService } from "./consent.service.js";
export { ConsentQrService } from "./qr.service.js";
export { consentQrRouter, consentQrPublicRouter } from "./qr.routes.js";
export { verifyReceipt, RECEIPT_TYPE } from "./primitives.js";
export { consentOperations, publicConsentOperations } from "./openapi.js";

export function createConsentModule(d: {
  db: Db;
  audit: AuditService;
  resolver: PermissionResolver;
  authenticate: RequestHandler;
  limiter: RateLimiter;
  signingKeyPem: string;
  keyId: string;
  subjectRefKey: Buffer;
  now?: () => Date;
}): { router: Router; publicRouter: Router; service: ConsentService } {
  const signer = new ReceiptSigner(createPrivateKey(d.signingKeyPem), d.keyId);
  const service = new ConsentService(d.db, d.audit, signer, d.subjectRefKey, d.now);
  return {
    router: consentRouter({ svc: service, authenticate: d.authenticate, resolver: d.resolver }),
    publicRouter: publicConsentRouter({ svc: service, limiter: d.limiter }),
    service,
  };
}
export {
  adminRecordBody,
  adminWithdrawBody,
  subjectBody,
} from "./schemas.js";
export { categoryPurposeMap, loaderRouter } from "./loader.routes.js";
export { consentBannerPlusRouter } from "./consent-proof.routes.js";
export { quickSetupRouter } from "./quick-setup.routes.js";
