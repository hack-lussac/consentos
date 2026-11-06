// Enforces ADR-0001 module boundaries and ADR-0002 data-access rules.
//  1. Code in apps/api/src/modules/<A>/... may import modules/<B> only via modules/<B> or modules/<B>/index(.js|.ts).
//  2. @prisma/client may be imported only from apps/api/src/database/** (forces use of withTenant()).
import path from "node:path";

const MODULE_RE = /[\\/]src[\\/]modules[\\/]([^\\/]+)[\\/]/;

function moduleOf(filePath) {
  const m = MODULE_RE.exec(filePath);
  return m ? m[1] : null;
}

/** Unit tests may exercise module internals; production code may not. */
function isTestFile(filePath) {
  return /[\\/]tests[\\/]/.test(filePath) || /\.test\.[jt]s$/.test(filePath);
}

function isDatabaseFile(filePath) {
  return /[\\/]src[\\/]database[\\/]/.test(filePath);
}

/** Resolve a relative specifier against the importing file; return [targetModule, restOfPath] or null. */
function targetInModules(fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  const abs = path.resolve(path.dirname(fromFile), spec).replace(/\\/g, "/");
  const m = /\/src\/modules\/([^/]+)(?:\/(.*))?$/.exec(abs);
  if (!m) return null;
  return [m[1], m[2] ?? ""];
}

const INDEX_RE = /^(index(\.(js|ts))?)?$/;

export default {
  meta: {
    type: "problem",
    docs: { description: "Enforce ConsentOS module boundaries and tenant-safe DB access" },
    schema: [],
    messages: {
      deepImport: "Import module '{{target}}' through its public API (modules/{{target}}/index), not '{{spec}}'.",
      prismaOutsideDb:
        "Prisma clients/adapters may only be imported in src/database/. Use withTenant()/withUser() from database/index instead.",
    },
  },
  create(context) {
    const file = context.filename ?? context.getFilename();
    const own = moduleOf(file);
    function check(node, spec) {
      if (typeof spec !== "string") return;
      const isPrismaPkg = /^@prisma\/(client|adapter-[a-z0-9-]+)(\/|$)/.test(spec);
      const isGeneratedClient =
        spec.startsWith(".") &&
        /\/src\/database\/generated(\/|$)/.test(path.resolve(path.dirname(file), spec).replace(/\\/g, "/"));
      if ((isPrismaPkg || isGeneratedClient) && !isDatabaseFile(file)) {
        context.report({ node, messageId: "prismaOutsideDb" });
        return;
      }
      const t = targetInModules(file, spec);
      if (!t) return;
      const [target, rest] = t;
      if (target === own) return; // intra-module imports are free
      if (isTestFile(file)) return;
      if (!INDEX_RE.test(rest)) context.report({ node, messageId: "deepImport", data: { target, spec } });
    }
    return {
      ImportDeclaration: (n) => check(n, n.source.value),
      ExportNamedDeclaration: (n) => n.source && check(n, n.source.value),
      ExportAllDeclaration: (n) => check(n, n.source.value),
      ImportExpression: (n) => n.source.type === "Literal" && check(n, n.source.value),
    };
  },
};
