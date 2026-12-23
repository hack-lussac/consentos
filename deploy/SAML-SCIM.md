# Company sign-in (SAML) and user sync (SCIM)

Both are off until an administrator sets them up in **Access and domains**. Nothing changes for anyone until then.

## How it behaves (read this first)

- **Company sign-in only works for people who belong to this one organization.** If a person is also a member of another organization, or is a platform account, they sign in with their password (or Google or Microsoft). This is deliberate: it means one organization's identity provider can never sign in someone who also works with another organization.
- It never creates an account by itself. The person must already be an active member that was added by user sync (SCIM).
- Two-step sign-in still applies. A person who has it turned on is asked for the code after the company sign-in.
- The sign-in must start from the link shown in ANTIMORA ("Sign-in link for your team"). A response that the identity provider sends on its own (IdP-initiated) is refused.
- Each answer is checked: signed by the certificate you saved, meant for this organization, not expired, an answer to a request made a moment ago, and never used twice.
- Passwords are not turned off. Members who have a password can still use it.

## 1. Company sign-in (SAML)

In ANTIMORA, open **Access and domains** and find **Company sign-in (SAML)**. Copy the **Entity ID** and **Reply URL (ACS)** into your identity provider as the service provider settings:

| Setting in your provider | Value |
|---|---|
| Audience / Entity ID / SP entity ID | shown in ANTIMORA |
| Reply URL / ACS URL / Single sign-on URL | shown in ANTIMORA |
| Name ID format | Email address |
| Name ID value | The person's email address (user.email / user.mail) |
| Signing | Sign the assertion (or the response). SHA-256 recommended |

Then copy three things back from your provider into ANTIMORA: the **entity ID (issuer)**, the **sign-in URL (SSO URL)** and the **signing certificate**, tick **Turn company sign-in on** and save. Send your team the **sign-in link**.

Provider notes:
- **Okta:** Applications, Create App Integration, SAML 2.0. Application username: Email.
- **Microsoft Entra ID:** Enterprise applications, New application, Create your own, then Single sign-on, SAML. Unique User Identifier (Name ID): `user.mail`, format Email address.
- **Google Workspace:** Apps, Web and mobile apps, Add custom SAML app. Name ID format: EMAIL. Name ID: Basic information, Primary email.

When the certificate is close to expiry, paste the new one in the same place. The page shows the expiry date.

## 2. User sync (SCIM)

In **User sync (SCIM)** choose a role for new people (an administrator role cannot be chosen) and create a token. **The token is shown once.** In your identity provider add a SCIM 2.0 app:

| Setting | Value |
|---|---|
| SCIM base URL | shown in ANTIMORA (ends in `/api/v1/scim/v2`) |
| Authentication | Bearer token (HTTP header), the token you created |
| Unique identifier | `userName` (the email address) |
| Supported actions | Create users, update user attributes, deactivate users |

What it does:
- **Create:** a new person gets an ANTIMORA account in this organization, with the role chosen for the token. The account has no password and an unverified email, so it can be reached only through company sign-in, or after the person proves they own the mailbox by choosing "Forgot password".
- **Switch off (active = false, or delete):** the person loses access to this organization straight away and their sessions end. Their history is kept. Switching on again gives access back.
- **It only manages people it created.** Members who joined by invitation (including every administrator) are never read, changed or switched off by it.
- **It never takes over an existing account.** If the email already has an ANTIMORA account, the sync is refused (409). Invite that person from ANTIMORA the usual way.
- If your organization has an email domain lock, people outside it are refused.
- It cannot switch off the last administrator.
- Groups are not synced. Roles are set per token. Change a person's role in ANTIMORA.

Revoke a token at any time in the same place. Every change is written to the audit log.

## 3. Check it

1. Create a test person in your identity provider and assign the app. They should appear in ANTIMORA's member list.
2. Open the sign-in link in a private window and sign in as that person.
3. Deactivate the person in your provider. Shortly after your provider sends the change, they show as suspended in the member list and the sign-in link is refused.
