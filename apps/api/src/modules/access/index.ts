export { AccessService, CNAME_TARGET, PUBLIC_EMAIL_DOMAINS, normalizeDomain, normalizeHost, type Tenant, type VercelConfig } from "./access.service.js";
export { accessRouter, requestHost, tenantGate } from "./access.routes.js";
export { identityRouter } from "./identity.routes.js";
export { IdentityService } from "./identity.service.js";
export { ScimService } from "./scim.service.js";
export { scimRouter } from "./scim.routes.js";
export { PlatformService } from "./platform.service.js";
export { platformRouter } from "./platform.routes.js";
