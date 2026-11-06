# Deprecated — do not use

This is the original standalone DSR module. It is not part of the pnpm workspace, is not compiled, and is
not used at runtime. The integrated, maintained version is `apps/api/src/modules/privacy/dsr-workflow/`
(backend) and `apps/web/src/features/dsr/` (frontend). Its manual SQL migration uses the wrong tenant GUC and
must never be applied. Kept for history only; see `docs/dsr/ARCHITECTURE.md`.
