-- Mailchimp joins Shopify, HubSpot and Salesforce as a customer system.
ALTER TABLE data_connections DROP CONSTRAINT IF EXISTS data_connections_provider_check;
ALTER TABLE data_connections ADD CONSTRAINT data_connections_provider_check
  CHECK (provider IN ('shopify', 'hubspot', 'salesforce', 'mailchimp'));
