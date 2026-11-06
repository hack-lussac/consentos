/** Independently licensable product modules. Entitlements are enforced server-side (Phase 7). */
export const PRODUCT_MODULES = ["privacy", "compliance"] as const;
export type ProductModule = (typeof PRODUCT_MODULES)[number];
