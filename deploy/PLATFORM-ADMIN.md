# Platform console and support access

Product staff can manage companies from a **Platform** page. They cannot read a company's data unless that company approves it.

## Create the first platform administrator

There is no screen or API for this on purpose. Run it in a terminal, from the `apps/api` folder:

    node --env-file=../../.env --import tsx scripts/platform-role.ts you@example.com super_admin

Roles: `super_admin` (list companies, suspend and restore, ask for support access), `platform_support` (list and ask for access only), `none` (take the role away; it takes effect at once).

The person must turn on two-step sign-in (Security settings). Until then the Platform page stays locked, and the database functions refuse the request too.

## What platform staff can see and do

- **Companies list:** name, address, region, plan, status, number of people and websites. No consent records, no personal data.
- **Suspend / restore (super admin only):** a written reason is required and goes into that company's audit log. A suspended company is locked out at once.
- **Support access:** staff ask with a reason. The company's own administrator sees it under Access and domains > Support access, approves it for 1 to 72 hours (view only, or view and change), and can end it at any moment. Nothing opens before approval. It ends by itself.
- While inside, staff get only the permissions of the level that was approved. They cannot approve, extend or read support grants. A suspended company stays closed to them.

## What is recorded

Request, approval, decline, revoke, early end, suspend and restore are all written to the company's audit log (staff actions as `support`, the company's decisions as `user`). Actions staff take inside the workspace appear in the same audit log under their own user.

## Not included

No email is sent when a request arrives: the company sees it on the Access page. Real people on your team should be given the role only after they have two-step sign-in on.
