-- Add optional identity verification requirement.
-- Existing privacy requests remain unaffected.

ALTER TABLE privacy_requests
ADD COLUMN identity_verification_required boolean NOT NULL DEFAULT false;
