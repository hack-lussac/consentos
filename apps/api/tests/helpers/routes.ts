import type { Router } from "express";

export interface RouteInfo { method: string; path: string }
interface Layer { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] }; matchers?: ((p: string) => unknown)[] }

/**
 * Lists every route registered on an Express router, including routers mounted inside it.
 * Express does not keep the mount path of a nested router, so `mounts` names the ones that are mounted under a prefix.
 */
export function listRoutes(router: Router, mounts: string[] = []): RouteInfo[] {
  const out: RouteInfo[] = [];
  const walk = (stack: Layer[], prefix: string) => {
    for (const l of stack) {
      if (l.route) {
        for (const m of Object.keys(l.route.methods)) if (l.route.methods[m]) out.push({ method: m.toUpperCase(), path: prefix + l.route.path });
      } else if (l.handle?.stack) {
        const sample = (p: string) => l.matchers?.some((fn) => fn(p));
        const own = mounts.find((p) => sample(`${p.replace(/:[A-Za-z]+/g, "x")}/probe`) && !sample("/__not_mounted__/probe"));
        walk(l.handle.stack, prefix + (own ?? ""));
      }
    }
  };
  walk((router as unknown as { stack: Layer[] }).stack, "");
  return out;
}

const UUID = "00000000-0000-4000-8000-000000000001";
/** Fills the :params of a route path with a real organization id and harmless placeholder values. */
export function fill(path: string, orgId: string): string {
  return path.replace(/:([A-Za-z]+)(\([^)]*\))?\??/g, (_m, name: string) => (name === "orgId" ? orgId : /id$/i.test(name) ? UUID : "EXAMPLE_KEY"));
}
