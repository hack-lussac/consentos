# Sign in with Google or Microsoft

People who already have an ANTIMORA account can sign in with Google or Microsoft instead of a password. It switches on by itself when the keys below are set. With no keys, nothing changes and no buttons appear.

What it does and does not do:

- It signs in **existing, email-verified accounts only**, matched by the email address the provider confirms. It never creates an account. An administrator invites people as before.
- A person who turned on two-step sign-in still has to enter their code. Roles, suspensions and the organization rules work exactly as with a password.
- An account that was never email-verified cannot be reached this way, so nobody can pre-register someone else's address and take it over.

## Google

1. In Google Cloud Console, open APIs and Services > Credentials > Create credentials > OAuth client ID > Web application.
2. Add this authorized redirect URI (your web address, not the API address): `https://<your-web-address>/api/v1/auth/oidc/google/callback`
3. On the Render API service set:
   - `OIDC_GOOGLE_CLIENT_ID`
   - `OIDC_GOOGLE_CLIENT_SECRET`

## Microsoft (your own company directory)

1. In the Azure portal, open Microsoft Entra ID > App registrations > New registration. Choose **Accounts in this organizational directory only**.
2. Add a Web redirect URI: `https://<your-web-address>/api/v1/auth/oidc/microsoft/callback`
3. Under Certificates and secrets, create a client secret.
4. On the Render API service set:
   - `OIDC_MICROSOFT_CLIENT_ID` (the Application (client) ID)
   - `OIDC_MICROSOFT_CLIENT_SECRET`
   - `OIDC_MICROSOFT_TENANT` (your Directory (tenant) ID, or your domain such as `contoso.com`)

Microsoft sign-in is for your own company directory only. `common`, `organizations` and `consumers` are refused on purpose: with those, anyone with any Microsoft account could claim an email address.

## Local testing

The web address is `http://localhost:5173`, so the redirect URI is `http://localhost:5173/api/v1/auth/oidc/google/callback`. Restart with `bash run.sh` after setting the variables.
