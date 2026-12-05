-- ConsentOS demo cookie data - LOCAL / DEVELOPMENT ONLY. Simulated scan history + cookie inventory.
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('app.current_org_id', :'org_id', true);
DO $$
DECLARE
  org uuid := current_setting('app.current_org_id')::uuid;
  site uuid; scan_new uuid; c record; cid uuid; n int := 0;
BEGIN
  SELECT id INTO site FROM websites
   WHERE organization_id = org AND status = 'active'
   ORDER BY (name LIKE 'Acme Retail website%') DESC, created_at DESC LIMIT 1;
  IF site IS NULL THEN RAISE EXCEPTION 'No active website in this organization. Run scripts/demo-modules.mjs first.'; END IF;

  INSERT INTO cookie_scans (organization_id, website_id, status, target_origin, started_at, completed_at, error_code, cookie_count)
  VALUES (org, site, 'FAILED', 'https://www.acmeretail.in', now() - interval '7 days', now() - interval '7 days' + interval '30 seconds', 'TIMEOUT', 0);
  INSERT INTO cookie_scans (organization_id, website_id, status, target_origin, started_at, completed_at, cookie_count)
  VALUES (org, site, 'COMPLETED', 'https://www.acmeretail.in', now() - interval '2 days', now() - interval '2 days' + interval '12 seconds', 0)
  RETURNING id INTO scan_new;

  FOR c IN SELECT * FROM (VALUES
    ('session_id',          '.acmeretail.in',   'NECESSARY',    'Keeps you signed in while you browse and check out.', 'Acme Retail', 'Session',   true,  true,  true,  'Lax'),
    ('csrftoken',           'www.acmeretail.in','NECESSARY',    'Protects forms against cross-site request forgery.',  'Acme Retail', 'Session',   true,  true,  true,  'Strict'),
    ('cart_id',             '.acmeretail.in',   'NECESSARY',    'Remembers the items in your basket.',                 'Acme Retail', '30 days',   true,  true,  false, 'Lax'),
    ('consentos_consent',   '.acmeretail.in',   'NECESSARY',    'Stores your cookie and consent choices.',             'ConsentOS',   '12 months', true,  true,  false, 'Lax'),
    ('lang_pref',           '.acmeretail.in',   'FUNCTIONAL',   'Remembers your preferred language.',                  'Acme Retail', '1 year',    true,  true,  false, 'Lax'),
    ('recently_viewed',     'www.acmeretail.in','FUNCTIONAL',   'Shows products you viewed recently.',                 'Acme Retail', '30 days',   true,  true,  false, 'Lax'),
    ('_ga',                 '.acmeretail.in',   'ANALYTICS',    'Distinguishes visitors for usage statistics.',        'Google Analytics', '2 years', true, true, false, 'Lax'),
    ('_ga_8K2M4PQX1Z',      '.acmeretail.in',   'ANALYTICS',    'Keeps session state for usage statistics.',           'Google Analytics', '2 years', true, true, false, 'Lax'),
    ('_gid',                '.acmeretail.in',   'ANALYTICS',    'Distinguishes visitors over 24 hours.',               'Google Analytics', '24 hours', true, true, false, 'Lax'),
    ('_hjSessionUser_3456', '.acmeretail.in',   'ANALYTICS',    'Session recordings and heatmaps.',                    'Hotjar',      '1 year',    true,  true,  false, 'Lax'),
    ('_fbp',                '.acmeretail.in',   'ADVERTISING',  'Measures and targets ads on Meta platforms.',         'Meta',        '3 months',  true,  true,  false, 'Lax'),
    ('_gcl_au',             '.acmeretail.in',   'ADVERTISING',  'Measures ad conversions.',                            'Google Ads',  '3 months',  true,  true,  false, 'Lax'),
    ('IDE',                 '.doubleclick.net', 'ADVERTISING',  'Serves and measures personalised ads.',               'Google (DoubleClick)', '13 months', false, true, true, 'None'),
    ('__cf_bm',             '.acmeretail.in',   'UNCLASSIFIED', '',                                                    NULL,          '30 minutes', true, true,  true,  'None'),
    ('ab_bucket',           'www.acmeretail.in','UNCLASSIFIED', '',                                                    NULL,          '90 days',   true,  false, false, NULL),
    ('mp_7f3a_mixpanel',    '.acmeretail.in',   'UNCLASSIFIED', '',                                                    NULL,          '1 year',    true,  true,  false, 'Lax')
  ) AS v(name, domain, category, purpose, provider, duration, first_party, secure, http_only, same_site)
  LOOP
    INSERT INTO cookie_inventory (organization_id, website_id, cookie_name, domain, cookie_path, category, purpose, provider, duration,
                                  is_first_party, secure, http_only, same_site, classification_source, last_scan_id,
                                  first_detected_at, last_detected_at)
    VALUES (org, site, c.name, c.domain, '/', c.category::cookie_category, c.purpose, c.provider, c.duration,
            c.first_party, c.secure, c.http_only, c.same_site,
            CASE WHEN c.category = 'UNCLASSIFIED' THEN 'scan' ELSE 'manual' END, scan_new,
            now() - interval '20 days', now() - interval '2 days')
    ON CONFLICT (organization_id, website_id, cookie_name, domain, cookie_path)
    DO UPDATE SET last_scan_id = EXCLUDED.last_scan_id, last_detected_at = EXCLUDED.last_detected_at
    RETURNING id INTO cid;
    INSERT INTO cookie_scan_results (organization_id, scan_id, cookie_id, cookie_name, domain, category, observed_at)
    VALUES (org, scan_new, cid, c.name, c.domain, c.category::cookie_category, now() - interval '2 days');
    n := n + 1;
  END LOOP;
  UPDATE cookie_scans SET cookie_count = n WHERE id = scan_new AND organization_id = org;
  RAISE NOTICE 'Added % cookies and 2 scans; 3 cookies left UNCLASSIFIED for review', n;
END $$;
COMMIT;
