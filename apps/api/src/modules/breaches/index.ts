// Public API of the breach management module.
export { BreachService, type Actor } from "./breach.service.js";
export { breachRouter } from "./breach.routes.js";
export { ContactProtector } from "./breach.crypto.js";
export * from "./breach.rules.js";
export { BreachWatchService } from "./watch.service.js";
export { breachWatchRouter, breachWatchPublicRouter } from "./watch.routes.js";
export { breachReportRouter } from "./breach-report.routes.js";
export { BreachResponseService } from "./response.service.js";
export { breachResponseRouter } from "./response.routes.js";
