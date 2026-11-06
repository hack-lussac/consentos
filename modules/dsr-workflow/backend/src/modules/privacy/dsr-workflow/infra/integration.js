export const unconfiguredSubjectNotifier = {
    async send() { return 'NOT_CONFIGURED'; },
};
export const noopStaffNotifier = {
    async notify() { },
};
let integration = null;
export function configureDsrWorkflow(i) { integration = i; }
export function getIntegration() {
    if (!integration)
        throw new Error('DSR workflow not configured: call configureDsrWorkflow() at startup');
    return integration;
}
//# sourceMappingURL=integration.js.map