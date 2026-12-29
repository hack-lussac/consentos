import { Router, type Router as ExpressRouter } from "express";
import cookieParser from "cookie-parser";
import type { Logger } from "pino";
import type { Redis } from "ioredis";
import type { Config } from "../config/env.js";
import type { Db } from "../database/index.js";
import { AuditService, auditOperations, auditRouter } from "../modules/audit/index.js";
import {
  authOperations,
  createAuthModule,
  RedisRateLimiter,
  type AuthModule,
  type RateLimiter,
} from "../modules/auth/index.js";
import {
  consentOperations,
  createConsentModule,
  publicConsentOperations,
  type ConsentService,
} from "../modules/consent/index.js";
import { CapturingEmailSender, ConsoleEmailSender, ResendEmailSender, type EmailSender } from "../modules/notifications/index.js";
import {
  ConsultantService,
  consultantRouter,
  createOrganizationsModule,
  organizationsOperations,
  type OrganizationsService,
} from "../modules/organizations/index.js";
import { orgContext, PermissionResolver } from "../modules/permissions/index.js";
import { cookieRouter, cookieOperations, cookieAuditRouter, cookieGovernanceRouter } from "../modules/cookies/index.js";
import { bannerRouter } from "../modules/banner/index.js";
import { consentBannerPlusRouter } from "../modules/consent/index.js";
import { iabRouter, iabPublicRouter } from "../modules/iab/index.js";
import { consentModeRouter, ConsentManagerService, DpdpProtector, SiteScanService, DpdpService, GuardianService, RetentionService, dpdpMachineRouter, dpdpPublicRouter, dpdpRouter } from "../modules/dpdp/index.js";
import { sendSignedWebhook } from "../modules/integrations/index.js";
import { PlanService, plansPublicRouter, plansRouter } from "../modules/billing/index.js";
import { BillingService } from "../modules/billing/index.js";
import { billingRouter, billingWebhookRouter } from "../modules/billing/index.js";
import { razorpayGateway } from "../modules/billing/index.js";
import { BreachService, BreachWatchService, ContactProtector, breachRouter, breachWatchPublicRouter, breachWatchRouter } from "../modules/breaches/index.js";
import { ConsentQrService, consentQrPublicRouter, consentQrRouter, quickSetupRouter } from "../modules/consent/index.js";
import { loaderRouter } from "../modules/consent/index.js";
import {
  privacyRouter,
  privacyOperations,
  buildDsrWorkflowRouter,
  buildSubjectPortalRouter,
  buildExportDownloadRouter,
  dsrOperations,
  dsrPublicOperations,
  configureDsrRuntime,
} from "../modules/privacy/index.js";
import { complianceRouter, complianceOperations, CompliancePostureService } from "../modules/compliance/index.js";
import { GrievanceService, grievanceRouter, privacyExtrasRouter } from "../modules/privacy/index.js";
import { DocumentService, RecordsService, TrustCenterService, documentsRouter, recordsRouter, trustPublicRouter, trustRouter } from "../modules/records/index.js";
import { AnalyticsService, analyticsRouter } from "../modules/analytics/index.js";
import { DataConnectService, dataConnectRouter } from "../modules/dataconnect/index.js";
import { DiscoveryService, discoveryRouter } from "../modules/discovery/index.js";
import { VendorService, vendorRouter } from "../modules/vendors/index.js";
import { vendorPlusRouter, vendorTprmRouter, VendorTprmService, vendorPortalRouter, VendorPortalService, VendorPortalPublic, vendorControlsRouter, VendorControlsService } from "../modules/vendors/index.js";
import { PersonReportService } from "../modules/discovery/index.js";
import { personReportRouter } from "../modules/discovery/index.js";
import { publicRequestRouter } from "../modules/privacy/index.js";
import { breachReportRouter, BreachResponseService, breachResponseRouter } from "../modules/breaches/index.js";
import { TrainingService, trainingRouter } from "../modules/training/index.js";
import { AuditPackService, AuditProgrammeService, BoardPackService, ReportScheduleService, auditPackRouter, auditProgrammeRouter, boardPackRouter, reportScheduleRouter } from "../modules/auditpack/index.js";
import { AutomationService, automationRouter } from "../modules/automation/index.js";
import { AccessService, IdentityService, PlatformService, ScimService, accessRouter, identityRouter, platformRouter, scimRouter, tenantGate } from "../modules/access/index.js";
import { setDynamicOriginCheck } from "../middleware/origins.js";
import { integrationsRouter, integrationsOperations, consentCheckRouter } from "../modules/integrations/index.js";
import { buildOpenApi } from "../openapi/build.js";
import { configureScanner } from "../common/scan.js";
import type { ApiOperation } from "../openapi/types.js";

export interface ApiDeps {
  config: Config;
  logger: Logger;
  db: Db;
  redis: Redis;
  /** Overrides for tests. */
  email?: EmailSender;
  limiter?: RateLimiter;
  now?: () => Date;
}

export interface Api {
  /** Mount at /api/v1. */
  router: ExpressRouter;
  /** Mount at /public/v1 (website-facing; per-website CORS). */
  publicRouter: ExpressRouter;
  auth: AuthModule;
  organizations: OrganizationsService;
  consent: ConsentService;
  permissions: PermissionResolver;
  email: EmailSender;
  /** Mounted routers with their prefixes: used by the OpenAPI contract test. */
  routeTable: { prefix: string; router: ExpressRouter }[];
  operations: ApiOperation[];
  publicOperations: ApiOperation[];
}

/** Composition root: wires modules together through their public APIs only. */
export function buildApi(deps: ApiDeps): Api {
  const { config } = deps;
  const email = deps.email ?? (config.email.transport === "capture"
    ? new CapturingEmailSender()
    : config.email.transport === "resend"
      ? new ResendEmailSender(config.email.from, config.email.resendApiKey ?? "")
      : new ConsoleEmailSender(deps.logger));
  const limiter = deps.limiter ?? new RedisRateLimiter(deps.redis, config.rateLimitPrefix);
  const optionalNow = deps.now ? { now: deps.now } : {};

  const auth = createAuthModule({
    db: deps.db,
    logger: deps.logger,
    email,
    limiter,
    signingKeyPem: config.auth.jwtSigningKeyPem,
    keyId: config.auth.jwtKeyId,
    accessTokenTtlSeconds: config.auth.accessTokenTtlSeconds,
    passwordPepper: config.auth.passwordPepper,
    mfaEncryptionKey: config.mfa.encryptionKey,
    mfaIssuer: config.mfa.issuer,
    settings: { ...config.auth, publicWebUrl: config.publicWebUrl },
    corsOrigins: config.corsOrigins,
    ...optionalNow,
  });
  const permissions = new PermissionResolver(deps.db);

  // DSR uses ANTIMORA's database, RBAC, tenant context and email transport (no second client).
  configureDsrRuntime({ config, db: deps.db, email, logger: deps.logger });
  const audit = new AuditService(deps.db, deps.now);
  const orgs = createOrganizationsModule({
    db: deps.db,
    logger: deps.logger,
    email,
    resolver: permissions,
    authenticate: auth.authenticate,
    publicWebUrl: config.publicWebUrl,
    audit,
    ...optionalNow,
  });
  const auditR = auditRouter({ svc: audit, authenticate: auth.authenticate, resolver: permissions });
  const consent = createConsentModule({
    db: deps.db,
    audit,
    resolver: permissions,
    authenticate: auth.authenticate,
    limiter,
    signingKeyPem: config.auth.jwtSigningKeyPem,
    keyId: config.auth.jwtKeyId,
    subjectRefKey: config.consent.subjectRefKey,
    ...optionalNow,
  });

  // Organization access: email domain lock + customers' own domains (modules/access).
  const vercelToken = process.env.VERCEL_API_TOKEN?.trim();
  const vercelProject = process.env.VERCEL_PROJECT_ID?.trim();
  const access = new AccessService(deps.db, audit, deps.logger, {
    publicWebUrl: config.publicWebUrl,
    staticOrigins: config.corsOrigins,
    vercel: vercelToken && vercelProject
      ? { token: vercelToken, projectId: vercelProject, ...(process.env.VERCEL_TEAM_ID?.trim() ? { teamId: process.env.VERCEL_TEAM_ID.trim() } : {}) }
      : null,
  });
  setDynamicOriginCheck((origin) => access.isCustomOrigin(origin));

  const router = Router();
  router.use(cookieParser());
  router.use(tenantGate(access));
  router.use("/auth", auth.router);
  // Customer systems (Shopify, HubSpot, Salesforce): find and erase a person's data for privacy requests.
  const dataConnectService = new DataConnectService(deps.db, audit, deps.logger);
  router.use(dataConnectRouter({ svc: dataConnectService, authenticate: auth.authenticate, resolver: permissions }));
  router.use(accessRouter({ svc: access, authenticate: auth.authenticate, resolver: permissions }));
  // Company sign-in (SAML) and user sync (SCIM): settings for administrators, and the token-protected sync endpoint.
  router.use(identityRouter({ svc: new IdentityService(deps.db, audit, { publicWebUrl: config.publicWebUrl, production: config.isProduction }), authenticate: auth.authenticate, resolver: permissions }));
  // Consultant console: an agency's clients and its report branding.
  router.use(consultantRouter({ svc: new ConsultantService(deps.db, permissions), authenticate: auth.authenticate }));
  // Platform console for product staff, and the company-side approval of support access.
  router.use(platformRouter({ svc: new PlatformService(deps.db, audit, { email, publicWebUrl: config.publicWebUrl }), authenticate: auth.authenticate, resolver: permissions }));
  router.use(scimRouter(new ScimService(deps.db, audit, `${config.publicWebUrl.replace(/\/+$/, "")}/api/v1/scim/v2`), `${config.publicWebUrl.replace(/\/+$/, "")}/api/v1/scim/v2`));
  router.use(orgs.router);
  router.use(auditR);
  router.use(consent.router);
  const breachProtect = new ContactProtector(config.consent.subjectRefKey, config.dsrEvidence.encryptionKeyBase64);
  const breachService = new BreachService(deps.db, audit, email, breachProtect, { publicWebUrl: config.publicWebUrl });
  router.use(breachRouter({ service: breachService, authenticate: auth.authenticate, resolver: permissions }));
  router.use(breachReportRouter({ db: deps.db, authenticate: auth.authenticate, resolver: permissions }));
  router.use(breachResponseRouter({ service: new BreachResponseService(deps.db, audit), db: deps.db, authenticate: auth.authenticate, resolver: permissions }));
  // Breach alerts: website watch, account activity, security-tool alerts and leak checks, reviewed before becoming a breach.
  const breachWatch = new BreachWatchService(deps.db, audit, email, breachProtect, breachService, { publicWebUrl: config.publicWebUrl });
  router.use(breachWatchRouter({ service: breachWatch, authenticate: auth.authenticate, resolver: permissions }));
  router.use(quickSetupRouter({ db: deps.db, consent: consent.service, authenticate: auth.authenticate, resolver: permissions }));
  router.use(consentModeRouter({ db: deps.db, authenticate: auth.authenticate, resolver: permissions, limiter }));
  const cookies = cookieRouter({ db: deps.db, authenticate: auth.authenticate, resolver: permissions });
  router.use(cookies);
  router.use(cookieAuditRouter({ db: deps.db, authenticate: auth.authenticate, resolver: permissions }));
  router.use(bannerRouter({ db: deps.db, audit, authenticate: auth.authenticate, resolver: permissions }));
  router.use(consentBannerPlusRouter({ db: deps.db, audit, consent: consent.service, authenticate: auth.authenticate, resolver: permissions }));
  router.use(cookieGovernanceRouter({ db: deps.db, audit, consent: consent.service, authenticate: auth.authenticate, resolver: permissions }));
  router.use(iabRouter({ db: deps.db, audit, authenticate: auth.authenticate, resolver: permissions }));
  // India DPDP: notices, retention and erasure, parental / guardian consent, readiness.
  const dpdpProtect = new DpdpProtector(config.consent.subjectRefKey, config.dsrEvidence.encryptionKeyBase64);
  const dpdp = new DpdpService(deps.db, audit, consent.service, { publicWebUrl: config.publicWebUrl });
  const dpdpRetention = new RetentionService(deps.db, audit, email, dpdpProtect);
  const dpdpGuardians = new GuardianService(deps.db, audit, email, dpdpProtect, dpdp, { publicWebUrl: config.publicWebUrl });
  const dpdpManagers = new ConsentManagerService(deps.db, audit, consent.service, dpdpProtect, sendSignedWebhook);
  router.use(dpdpRouter({ dpdp, retention: dpdpRetention, guardians: dpdpGuardians, managers: dpdpManagers, scans: new SiteScanService(deps.db, audit), authenticate: auth.authenticate, resolver: permissions }));
  router.use(dpdpMachineRouter({ db: deps.db, limiter, retention: dpdpRetention, guardians: dpdpGuardians }));
  const privacy = privacyRouter({ db: deps.db, authenticate: auth.authenticate, resolver: permissions });
  router.use(privacy);
  router.use(privacyExtrasRouter({ db: deps.db, authenticate: auth.authenticate, resolver: permissions }));
  router.use(grievanceRouter({ service: new GrievanceService(deps.db, audit), authenticate: auth.authenticate, resolver: permissions }));

  // DSR staff workflow: JWT authentication + active organization membership.
  const dsrBase = "/organizations/:orgId/privacy-workflow";
  const dsrWorkflow = buildDsrWorkflowRouter();
  router.use(dsrBase, auth.authenticate, orgContext(permissions), dsrWorkflow);
  const compliance = complianceRouter({ db: deps.db, authenticate: auth.authenticate, resolver: permissions, email, publicWebUrl: config.publicWebUrl });
  router.use(compliance);
  // Records & Risks 2.0: data list, risk register, guided DPIA, law checklist (reads the posture and DPDP readiness checks).
  const recordsPosture = new CompliancePostureService(deps.db);
  const recordsService = new RecordsService(deps.db, audit, {
    posture: (orgId, userId) => recordsPosture.evaluate(orgId, userId),
    readiness: (orgId, userId) => dpdp.readiness(orgId, { userId }),
  });
  router.use(recordsRouter({ service: recordsService, authenticate: auth.authenticate, resolver: permissions }));
  // Company document library: versions, expiry dates, scan before saving.
  const consentQr = new ConsentQrService(deps.db, audit, consent.service);
  router.use(consentQrRouter({ svc: consentQr, authenticate: auth.authenticate, resolver: permissions }));
  const trust = new TrustCenterService(deps.db, audit);
  router.use(trustRouter({ svc: trust, authenticate: auth.authenticate, resolver: permissions }));
  router.use(documentsRouter({ svc: new DocumentService(deps.db, audit), authenticate: auth.authenticate, resolver: permissions }));
  // Data discovery: finds where personal data lives (databases, files, website forms) and can add what it finds to the data list.
  // Audit report pack: one report that pulls the evidence from every part of the product (needs compliance:read).
  const auditPackService = new AuditPackService(deps.db, audit);
  router.use(auditPackRouter({ service: auditPackService, authenticate: auth.authenticate, resolver: permissions }));
  router.use(auditProgrammeRouter({ service: new AuditProgrammeService(deps.db, audit), authenticate: auth.authenticate, resolver: permissions }));
  const boardPackService = new BoardPackService(deps.db, audit, auditPackService);
  router.use(boardPackRouter({ service: boardPackService, authenticate: auth.authenticate, resolver: permissions }));
  // Scheduled reports: the board pack PDF emailed on a schedule by the background worker.
  router.use(reportScheduleRouter({ service: new ReportScheduleService(deps.db, audit, boardPackService, { email, publicWebUrl: config.publicWebUrl, warn: (msg, err) => deps.logger.warn({ err }, msg) }), authenticate: auth.authenticate, resolver: permissions }));
  // Automation: weekly summary email, autopilot (sorts cookies, drafts the privacy notice) and the health of the background worker.
  router.use(automationRouter({
    service: new AutomationService(deps.db, audit, { email, publicWebUrl: config.publicWebUrl, emailTransport: config.email.transport, setupEnv: process.env, vendors: new VendorService(deps.db, audit, { email, publicWebUrl: config.publicWebUrl }), publicApiUrl: process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT ?? 4000}`, warn: (msg, err) => deps.logger.warn({ err }, msg) }),
    authenticate: auth.authenticate,
    resolver: permissions,
    findUser: async (id) => { const [u] = await deps.db.$queryRaw<{ email: string; name: string }[]>`SELECT email::text AS email, coalesce(display_name, email::text) AS name FROM users WHERE id = ${id}::uuid`; return u ?? null; },
  }));
  // Staff training and policy sign-off: policies and training for the whole team, with a quiz, a signed record and reminders.
  router.use(trainingRouter({
    service: new TrainingService(deps.db, audit, { email, publicWebUrl: config.publicWebUrl, warn: (msg, err) => deps.logger.warn({ err }, msg) }),
    authenticate: auth.authenticate,
    resolver: permissions,
  }));
  // Vendor register: every company that handles personal data for the organization, with agreements, reviews and renewal reminders.
  const vendorService = new VendorService(deps.db, audit, { email, publicWebUrl: config.publicWebUrl, warn: (msg, err) => deps.logger.warn({ err }, msg) });
  router.use(vendorRouter({
    service: vendorService,
    authenticate: auth.authenticate,
    resolver: permissions,
  }));
  router.use(vendorPlusRouter({ db: deps.db, vendors: vendorService, email, publicWebUrl: config.publicWebUrl, limiter, authenticate: auth.authenticate, resolver: permissions }));
  const vendorTprm = new VendorTprmService(deps.db, audit);
  router.use(vendorTprmRouter({ service: vendorTprm, authenticate: auth.authenticate, resolver: permissions }));
  // Optional antivirus: set CLAMAV_HOST (and CLAMAV_PORT, default 3310) to scan vendor files with a ClamAV server. CLAMAV_REQUIRED=1 refuses files when it is down.
  const clam = process.env.CLAMAV_HOST ? { host: process.env.CLAMAV_HOST, port: Number(process.env.CLAMAV_PORT ?? 3310) || 3310, required: process.env.CLAMAV_REQUIRED === "1" } : undefined;
  configureScanner(clam);
  const vendorPortal = new VendorPortalService(deps.db, audit, { email, publicWebUrl: config.publicWebUrl, ...(clam ? { clam } : {}), warn: (msg, err) => deps.logger.warn({ err }, msg) });
  router.use(vendorControlsRouter({ service: new VendorControlsService(deps.db, audit, vendorTprm, vendorPortal), authenticate: auth.authenticate, resolver: permissions }));
  router.use(vendorPortalRouter({ staff: vendorPortal, vendor: new VendorPortalPublic(deps.db, clam), limiter, authenticate: auth.authenticate, resolver: permissions }));
  router.use(publicRequestRouter({ db: deps.db, limiter, email, publicWebUrl: config.publicWebUrl, resolveKey: async (k) => { const x = await consent.service.resolvePublicKey(k); return x ? { organizationId: x.organizationId, websiteId: x.websiteId, name: x.name } : null; } }));
  const discoveryService = new DiscoveryService(deps.db, audit, { records: recordsService, email, publicWebUrl: config.publicWebUrl, warn: (msg, err) => deps.logger.warn({ err }, msg) });
  router.use(personReportRouter({ service: new PersonReportService(discoveryService, dataConnectService), authenticate: auth.authenticate, resolver: permissions }));
  router.use(discoveryRouter({
    service: discoveryService,
    authenticate: auth.authenticate,
    resolver: permissions,
  }));
  // Dashboard analytics: the overall report and the overview of what needs attention today.
  router.use(analyticsRouter({ service: new AnalyticsService(deps.db, recordsPosture), authenticate: auth.authenticate, resolver: permissions }));
  const integrations = integrationsRouter({ db: deps.db, authenticate: auth.authenticate, resolver: permissions, consent: consent.service, limiter });
  router.use(integrations);
  const consentCheck = consentCheckRouter({ db: deps.db, consent: consent.service, limiter });
  router.use(consentCheck);

  const operations = [...authOperations, ...organizationsOperations, ...auditOperations, ...consentOperations, ...cookieOperations, ...privacyOperations, ...dsrOperations, ...complianceOperations, ...integrationsOperations];

  // Public routers: data-subject portal + token export download (own body parser and rate limits),
  // then the website-facing consent API. Mounted at /public/v1 before the staff CORS policy.
  const plans = new PlanService(deps.db, deps.config.salesEmail);
  router.use(plansRouter({ svc: plans, authenticate: auth.authenticate, resolver: permissions }));
  const rz = deps.config.razorpay;
  const billing = new BillingService(deps.db, audit, { gateway: rz ? razorpayGateway(rz.keyId, rz.keySecret) : null, keyId: rz?.keyId ?? null, keySecret: rz?.keySecret ?? null, webhookSecret: rz?.webhookSecret ?? null, email, publicWebUrl: deps.config.publicWebUrl, warn: (m, err) => deps.logger.error({ err }, m) });
  router.use(billingRouter({ service: billing, authenticate: auth.authenticate, resolver: permissions }));
  const publicRouter = Router();
  publicRouter.use(billingWebhookRouter(billing));
  publicRouter.use(plansPublicRouter(plans));
  publicRouter.use(trustPublicRouter({ svc: trust, limiter }));
  publicRouter.use(consentQrPublicRouter({ svc: consentQr, limiter }));
  publicRouter.use("/dsr-portal", buildSubjectPortalRouter(limiter));
  publicRouter.use("/dsr-exports", buildExportDownloadRouter(limiter));
  publicRouter.use(consent.publicRouter);
  publicRouter.use(breachWatchPublicRouter({ service: breachWatch, limiter }));
  publicRouter.use(loaderRouter({ svc: consent.service, db: deps.db, limiter, log: (msg, err) => deps.logger.error({ err }, msg) }));
  publicRouter.use(iabPublicRouter({ db: deps.db, svc: consent.service }));
  publicRouter.use(dpdpPublicRouter({ db: deps.db, limiter, dpdp, guardians: dpdpGuardians, managers: dpdpManagers, svc: consent.service }));
  if (!config.isProduction) {
    // Machine-readable API descriptions (OpenAPI 3.1). Not exposed in production.
    const doc = buildOpenApi(operations, { version: "0.2.0" });
    const publicDoc = {
      ...buildOpenApi([...publicConsentOperations, ...dsrPublicOperations], { version: "0.2.0" }),
      servers: [{ url: "/public/v1" }],
    };
    router.get("/openapi.json", (_req, res) => void res.json(doc));
    router.get("/openapi-public.json", (_req, res) => void res.json(publicDoc));
  }

  return {
    router,
    publicRouter,
    auth,
    organizations: orgs.service,
    consent: consent.service,
    permissions,
    email,
    operations,
    publicOperations: [...publicConsentOperations, ...dsrPublicOperations],
    routeTable: [
      { prefix: "/auth", router: auth.router },
      { prefix: "", router: orgs.router },
      { prefix: "", router: auditR },
      { prefix: "", router: consent.router },
      { prefix: "", router: cookies },
      { prefix: "", router: privacy },
      { prefix: dsrBase, router: dsrWorkflow },
      { prefix: "", router: compliance },
      { prefix: "", router: integrations },
      { prefix: "", router: consentCheck },
    ],
  };
}
