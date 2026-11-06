# CRM connectors

HubSpot and Salesforce adapters are implemented as server-side consent upsert clients. Supply access tokens at runtime from your secret manager. Do not commit credentials or send them to the browser.

Before enabling a connector:

- Create the custom consent fields listed in the provider adapter.
- Configure OAuth/connected-app permissions with least privilege.
- Validate provider tenant/instance URLs and token scopes.
- Add an organization-scoped integration record and credential encryption/rotation in your deployment secret store.
- Implement your organization's approved mapping from data-subject identity to CRM contact.
- Use a durable job queue and idempotency key for retries; do not call these adapters directly from a browser request.

The adapters are provider API clients, not a complete OAuth installation/consent-sync workflow. Provider credentials and tenant configuration are required to exercise them.
