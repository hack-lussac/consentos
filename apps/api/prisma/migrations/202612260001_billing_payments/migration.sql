-- Online payment: what was ordered and paid, GST invoices, and one safe function that switches a plan on after a verified payment.
CREATE TABLE IF NOT EXISTS billing_payments (
  id                   uuid PRIMARY KEY,
  organization_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  plan_key             text NOT NULL,
  period               text NOT NULL CHECK (period IN ('monthly', 'yearly')),
  base_paise           bigint NOT NULL CHECK (base_paise > 0),
  gst_paise            bigint NOT NULL CHECK (gst_paise >= 0),
  total_paise          bigint NOT NULL CHECK (total_paise > 0),
  currency             text NOT NULL DEFAULT 'INR',
  status               text NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'PAID', 'FAILED')),
  provider             text NOT NULL DEFAULT 'razorpay',
  provider_order_id    text NOT NULL,
  provider_payment_id  text,
  buyer_name           text NOT NULL DEFAULT '' CHECK (length(buyer_name) <= 160),
  buyer_gstin          text NOT NULL DEFAULT '' CHECK (length(buyer_gstin) <= 15),
  buyer_address        text NOT NULL DEFAULT '' CHECK (length(buyer_address) <= 400),
  created_by           uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  paid_at              timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS billing_payments_order_idx ON billing_payments (provider_order_id);
CREATE UNIQUE INDEX IF NOT EXISTS billing_payments_payment_idx ON billing_payments (provider_payment_id) WHERE provider_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS billing_payments_org_idx ON billing_payments (organization_id, created_at DESC);
ALTER TABLE billing_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_payments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS billing_payments_tenant_policy ON billing_payments;
CREATE POLICY billing_payments_tenant_policy ON billing_payments USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
DROP POLICY IF EXISTS billing_payments_owner ON billing_payments;
CREATE POLICY billing_payments_owner ON billing_payments FOR ALL USING (current_user = 'consentos_owner') WITH CHECK (current_user = 'consentos_owner');
-- The app may create an order; only the activation function (run as the owner) marks it paid.
GRANT SELECT, INSERT ON billing_payments TO consentos_app;

CREATE SEQUENCE IF NOT EXISTS billing_invoice_seq;
CREATE TABLE IF NOT EXISTS billing_invoices (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  payment_id       uuid NOT NULL UNIQUE REFERENCES billing_payments(id) ON DELETE CASCADE,
  number           text NOT NULL UNIQUE,
  plan_name        text NOT NULL,
  period           text NOT NULL,
  period_start     timestamptz NOT NULL,
  period_end       timestamptz NOT NULL,
  base_paise       bigint NOT NULL,
  gst_paise        bigint NOT NULL,
  total_paise      bigint NOT NULL,
  buyer_name       text NOT NULL DEFAULT '',
  buyer_gstin      text NOT NULL DEFAULT '',
  buyer_address    text NOT NULL DEFAULT '',
  issued_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS billing_invoices_org_idx ON billing_invoices (organization_id, issued_at DESC);
ALTER TABLE billing_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_invoices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS billing_invoices_tenant_policy ON billing_invoices;
CREATE POLICY billing_invoices_tenant_policy ON billing_invoices FOR SELECT USING (organization_id = app.current_org_id());
DROP POLICY IF EXISTS billing_invoices_owner ON billing_invoices;
CREATE POLICY billing_invoices_owner ON billing_invoices FOR ALL USING (current_user = 'consentos_owner') WITH CHECK (current_user = 'consentos_owner');
GRANT SELECT ON billing_invoices TO consentos_app;

-- Called by the API only after it has verified Razorpay's signature. Runs as the database owner (the only role allowed to change a
-- subscription), is safe to call twice for the same order, and returns what the app needs to confirm to the customer.
CREATE OR REPLACE FUNCTION billing_complete_payment(p_order text, p_payment text, p_amount_paise bigint)
RETURNS TABLE(organization_id uuid, invoice_id uuid, invoice_number text, plan_key text, period_end timestamptz, already boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  pay billing_payments%ROWTYPE;
  plan_row plans%ROWTYPE;
  sub subscriptions%ROWTYPE;
  inv billing_invoices%ROWTYPE;
  v_start timestamptz;
  v_end timestamptz;
  v_name text;
  v_fy text;
  v_now timestamptz := now();
  ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  SELECT * INTO pay FROM billing_payments WHERE provider_order_id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown order' USING ERRCODE = 'P0002'; END IF;
  IF pay.status = 'PAID' THEN
    SELECT * INTO inv FROM billing_invoices i WHERE i.payment_id = pay.id;
    RETURN QUERY SELECT pay.organization_id, inv.id, inv.number, pay.plan_key, inv.period_end, true; RETURN;
  END IF;
  IF p_amount_paise IS DISTINCT FROM pay.total_paise THEN RAISE EXCEPTION 'Amount does not match the order' USING ERRCODE = '22023'; END IF;

  SELECT name INTO v_name FROM plan_limits WHERE plan_limits.plan_key = pay.plan_key AND listed;
  IF v_name IS NULL THEN RAISE EXCEPTION 'Unknown plan' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO plan_row FROM plans WHERE key = pay.plan_key ORDER BY version DESC LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO plans (id, key, version, name, is_active) VALUES (gen_random_uuid(), pay.plan_key, 1, v_name, true) RETURNING * INTO plan_row;
  END IF;

  SELECT * INTO sub FROM subscriptions s WHERE s.organization_id = pay.organization_id ORDER BY s.created_at DESC LIMIT 1;
  IF FOUND AND sub.plan_id = plan_row.id AND sub.status = 'active' AND sub.current_period_end IS NOT NULL AND sub.current_period_end > v_now THEN
    v_start := sub.current_period_end;   -- renewing the same plan early: add on to the end of the paid period
  ELSE
    v_start := v_now;
  END IF;
  v_end := v_start + CASE pay.period WHEN 'yearly' THEN interval '1 year' ELSE interval '1 month' END;

  IF FOUND THEN
    UPDATE subscriptions SET plan_id = plan_row.id, status = 'active', provider = 'razorpay', provider_ref = p_payment, current_period_end = v_end, updated_at = v_now WHERE id = sub.id;
  ELSE
    INSERT INTO subscriptions (id, organization_id, plan_id, status, provider, provider_ref, current_period_end, updated_at)
    VALUES (gen_random_uuid(), pay.organization_id, plan_row.id, 'active', 'razorpay', p_payment, v_end, v_now);
  END IF;

  UPDATE billing_payments SET status = 'PAID', provider_payment_id = p_payment, paid_at = v_now WHERE id = pay.id;
  v_fy := CASE WHEN extract(month FROM ist) >= 4 THEN extract(year FROM ist)::int || '-' || lpad(((extract(year FROM ist)::int + 1) % 100)::text, 2, '0')
               ELSE (extract(year FROM ist)::int - 1) || '-' || lpad((extract(year FROM ist)::int % 100)::text, 2, '0') END;
  INSERT INTO billing_invoices (id, organization_id, payment_id, number, plan_name, period, period_start, period_end, base_paise, gst_paise, total_paise, buyer_name, buyer_gstin, buyer_address)
  VALUES (gen_random_uuid(), pay.organization_id, pay.id, 'ANT/' || v_fy || '/' || lpad(nextval('billing_invoice_seq')::text, 6, '0'), v_name, pay.period, v_start, v_end,
          pay.base_paise, pay.gst_paise, pay.total_paise, pay.buyer_name, pay.buyer_gstin, pay.buyer_address)
  RETURNING * INTO inv;
  RETURN QUERY SELECT pay.organization_id, inv.id, inv.number, pay.plan_key, v_end, false;
END $$;
REVOKE ALL ON FUNCTION billing_complete_payment(text, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_complete_payment(text, text, bigint) TO consentos_app;
