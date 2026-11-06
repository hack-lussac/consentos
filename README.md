# ConsentOS Customer Onboarding patch

## Included
- `apps/web/src/pages/onboarding.tsx`: 11-step onboarding wizard.

## IMPORTANT: merge route/navigation additions; do not replace these files
Your current project already contains custom DSR and Integrations navigation/routes. To avoid removing them, add only the following lines to the ACTIVE files:

### `apps/web/src/main.tsx`
Add import alongside other page imports:

```tsx
import { OnboardingPage } from "./pages/onboarding";
```

Add both route entries inside the authenticated `children` array:

```tsx
{ path: "/onboarding", element: <OnboardingPage /> },
{ path: "/o/:orgId/onboarding", element: <OnboardingPage /> },
```

### `apps/web/src/layouts/AppLayout.tsx`
Add this link before the organization navigation block (or in the account/setup navigation area):

```tsx
<NavLink to={orgId ? `/o/${orgId}/onboarding` : "/onboarding"} className={link}>
  Customer onboarding
</NavLink>
```

Do not replace the full `main.tsx` or `AppLayout.tsx`; merge only these additions so your existing Integrations, Developer, Compliance and DSR routes remain intact.

## Existing backend operations used
- `POST /api/v1/organizations` creates an organization, provisions default roles, assigns the creator as org_admin and creates the free plan subscription. Email must already be verified.
- `GET/PATCH /api/v1/organizations/:orgId` reads and updates the organization name. The update schema does not support legal entity profile fields.
- `GET /api/v1/organizations/:orgId/roles` lists roles.
- `GET/POST /api/v1/organizations/:orgId/invitations` lists and sends invitations.
- Existing Integrations and Consent Center pages are linked rather than duplicated.

## Deliberate limitations
The reviewed backend has no website/domain registration model or domain ownership verification endpoint, no SDK installation heartbeat endpoint, and no onboarding status API. The wizard explicitly marks these checks as unverified and does not fake success. The domain input is page-local only. Full persistence and DNS TXT / HTTPS challenge verification require additive backend schema, routes, service logic, audit events and tests.

The current company profile API supports only organization name updates; company legal name, address, industry and registration identifiers are not modeled here.

## Apply and verify
Copy `apps/web/src/pages/onboarding.tsx` into the matching active project path, merge the route/navigation additions above, then run:

```bash
pnpm --filter @consentos/web typecheck
pnpm --filter @consentos/web build
```

No database migration is included. No live API or database was modified while preparing this patch.
