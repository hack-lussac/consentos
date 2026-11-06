-- ConsentOS Phase 4 foundation: tenant-scoped privacy request management.
CREATE TYPE privacy_request_type AS ENUM ('ACCESS','RECTIFICATION','ERASURE','DATA_PORTABILITY','RESTRICTION','OBJECTION','GRIEVANCE','NOMINATION','OTHER');
CREATE TYPE privacy_request_status AS ENUM ('SUBMITTED','IDENTITY_VERIFICATION','UNDER_REVIEW','IN_PROGRESS','AWAITING_INFORMATION','APPROVAL_PENDING','COMPLETED','REJECTED','CANCELLED');
CREATE TYPE privacy_comment_visibility AS ENUM ('INTERNAL','SUBJECT_VISIBLE');
CREATE TABLE privacy_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 request_type privacy_request_type NOT NULL, status privacy_request_status NOT NULL DEFAULT 'SUBMITTED',
 subject_name text NOT NULL CHECK(length(subject_name) BETWEEN 1 AND 160), subject_email citext NOT NULL CHECK(length(subject_email::text)<=254),
 description text NOT NULL CHECK(length(description) BETWEEN 10 AND 5000), jurisdiction text,
 created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT, assigned_to uuid, due_at timestamptz,
 resolution_note text CHECK(resolution_note IS NULL OR length(resolution_note)<=3000), completed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT privacy_requests_org_id_unique UNIQUE(organization_id,id),
 CONSTRAINT privacy_requests_assignee_membership_fk FOREIGN KEY(organization_id,assigned_to) REFERENCES memberships(organization_id,user_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX privacy_requests_org_status_created_idx ON privacy_requests(organization_id,status,created_at DESC);
CREATE INDEX privacy_requests_org_due_idx ON privacy_requests(organization_id,due_at) WHERE completed_at IS NULL;
CREATE INDEX privacy_requests_org_email_idx ON privacy_requests(organization_id,subject_email);
CREATE TABLE privacy_request_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, request_id uuid NOT NULL,
 actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL, event_type text NOT NULL, event_data jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,request_id) REFERENCES privacy_requests(organization_id,id) ON DELETE CASCADE
);
CREATE INDEX privacy_request_events_request_idx ON privacy_request_events(organization_id,request_id,created_at);
CREATE TABLE privacy_request_comments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, request_id uuid NOT NULL,
 author_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT, body text NOT NULL CHECK(length(body) BETWEEN 1 AND 5000),
 visibility privacy_comment_visibility NOT NULL DEFAULT 'INTERNAL', created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,request_id) REFERENCES privacy_requests(organization_id,id) ON DELETE CASCADE
);
CREATE INDEX privacy_request_comments_request_idx ON privacy_request_comments(organization_id,request_id,created_at);
CREATE OR REPLACE FUNCTION app.reject_privacy_event_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF; RAISE EXCEPTION 'privacy request events are append-only' USING ERRCODE='55000'; END; $$;
CREATE TRIGGER privacy_request_events_immutable BEFORE UPDATE OR DELETE ON privacy_request_events FOR EACH ROW EXECUTE FUNCTION app.reject_privacy_event_mutation();
ALTER TABLE privacy_requests ENABLE ROW LEVEL SECURITY; ALTER TABLE privacy_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY privacy_requests_tenant_policy ON privacy_requests USING(organization_id=app.current_org_id()) WITH CHECK(organization_id=app.current_org_id());
ALTER TABLE privacy_request_events ENABLE ROW LEVEL SECURITY; ALTER TABLE privacy_request_events FORCE ROW LEVEL SECURITY;
CREATE POLICY privacy_request_events_tenant_policy ON privacy_request_events USING(organization_id=app.current_org_id()) WITH CHECK(organization_id=app.current_org_id());
ALTER TABLE privacy_request_comments ENABLE ROW LEVEL SECURITY; ALTER TABLE privacy_request_comments FORCE ROW LEVEL SECURITY;
CREATE POLICY privacy_request_comments_tenant_policy ON privacy_request_comments USING(organization_id=app.current_org_id()) WITH CHECK(organization_id=app.current_org_id());
