-- Organization-wide two-step sign-in. When require_mfa is true, a member whose account has no two-step
-- sign-in cannot use the organization until they turn it on (checked on every request, like the email domain lock).
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS require_mfa boolean NOT NULL DEFAULT false;
