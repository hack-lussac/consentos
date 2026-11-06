-- ConsentOS DSR schema migration
-- Additive only: creates DSR-specific objects.

CREATE TYPE "dsr_workflow_stage" AS ENUM ('INTAKE_VERIFIED', 'DISCOVERY', 'AWAITING_SUBJECT_INFO', 'FULFILLMENT', 'PENDING_APPROVAL', 'PENDING_REJECTION_APPROVAL', 'APPROVED', 'REJECTED', 'RESPONDED', 'CLOSED');

CREATE TYPE "dsr_sla_status" AS ENUM ('ON_TRACK', 'AT_RISK', 'OVERDUE', 'PAUSED', 'MET', 'BREACHED');

CREATE TYPE "dsr_approval_stage" AS ENUM ('FINAL_RESPONSE', 'REQUEST_REJECTION', 'DEADLINE_EXTENSION', 'ERASURE_EXECUTION', 'EXPORT_RELEASE');

CREATE TYPE "dsr_approval_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

CREATE TYPE "dsr_task_type" AS ENUM ('DISCOVERY', 'FULFILLMENT', 'REVIEW', 'OTHER');

CREATE TYPE "dsr_task_status" AS ENUM ('OPEN', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED');

CREATE TYPE "dsr_discovery_result" AS ENUM ('NO_DATA_FOUND', 'DATA_FOUND', 'PARTIAL', 'ERROR');

CREATE TYPE "dsr_fulfillment_status" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'PENDING_REVIEW', 'VERIFIED', 'COMPLETED', 'EXCEPTION');

CREATE TYPE "dsr_extension_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TYPE "dsr_message_visibility" AS ENUM ('INTERNAL', 'SUBJECT_VISIBLE');

CREATE TYPE "dsr_message_direction" AS ENUM ('INBOUND', 'OUTBOUND', 'INTERNAL');

CREATE TYPE "dsr_message_kind" AS ENUM ('COMMENT', 'REVIEWER_NOTE', 'SUBJECT_MESSAGE', 'INFO_REQUEST', 'STATUS_UPDATE', 'EXTENSION_NOTICE', 'COMPLETION_NOTICE', 'REJECTION_NOTICE');

CREATE TYPE "dsr_delivery_status" AS ENUM ('NOT_APPLICABLE', 'QUEUED', 'SENT', 'FAILED', 'NOT_CONFIGURED');

CREATE TYPE "dsr_evidence_category" AS ENUM ('APPROVAL', 'FULFILLMENT', 'EXPORT', 'DELETION', 'DISCOVERY', 'COMMUNICATION', 'OTHER');

CREATE TYPE "dsr_reminder_status" AS ENUM ('SCHEDULED', 'SENT', 'CANCELLED');

CREATE TYPE "dsr_actor_type" AS ENUM ('USER', 'SYSTEM', 'DATA_SUBJECT');

CREATE TABLE "dsr_sla_policies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_type" TEXT NOT NULL,
    "jurisdiction" TEXT NOT NULL DEFAULT 'DEFAULT',
    "name" TEXT NOT NULL,
    "response_days" INTEGER NOT NULL,
    "day_type" TEXT NOT NULL DEFAULT 'CALENDAR',
    "at_risk_threshold_pct" INTEGER NOT NULL DEFAULT 80,
    "allow_clock_pause" BOOLEAN NOT NULL DEFAULT false,
    "max_extensions" INTEGER NOT NULL DEFAULT 1,
    "max_extension_days" INTEGER NOT NULL DEFAULT 0,
    "reminder_offset_days" INTEGER[] DEFAULT ARRAY[7, 3, 1]::INTEGER[],
    "holidays" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "require_separation_of_duties" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dsr_sla_policies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_workflows" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "stage" "dsr_workflow_stage" NOT NULL DEFAULT 'INTAKE_VERIFIED',
    "sla_policy_id" UUID NOT NULL,
    "sla_started_at" TIMESTAMPTZ(6) NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "original_due_at" TIMESTAMPTZ(6) NOT NULL,
    "paused_at" TIMESTAMPTZ(6),
    "paused_total_seconds" INTEGER NOT NULL DEFAULT 0,
    "completed_at" TIMESTAMPTZ(6),
    "sla_status" "dsr_sla_status" NOT NULL DEFAULT 'ON_TRACK',
    "escalation_level" INTEGER NOT NULL DEFAULT 0,
    "separation_of_duties_required" BOOLEAN NOT NULL DEFAULT true,
    "closed_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dsr_workflows_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_deadline_extensions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "extension_days" INTEGER NOT NULL,
    "justification" TEXT NOT NULL,
    "status" "dsr_extension_status" NOT NULL DEFAULT 'PENDING',
    "approval_id" UUID,
    "previous_due_at" TIMESTAMPTZ(6) NOT NULL,
    "new_due_at" TIMESTAMPTZ(6),
    "subject_notified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dsr_deadline_extensions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_escalations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "triggered_by" "dsr_actor_type" NOT NULL,
    "actor_id" UUID,
    "escalated_to_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dsr_escalations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_reminders" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "scheduled_for" TIMESTAMPTZ(6) NOT NULL,
    "status" "dsr_reminder_status" NOT NULL DEFAULT 'SCHEDULED',
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dsr_reminders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_approvals" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "stage" "dsr_approval_stage" NOT NULL,
    "status" "dsr_approval_status" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "assigned_approver_id" UUID,
    "decided_by_id" UUID,
    "decision_note" TEXT,
    "rejection_reason" TEXT,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(6),
    "subject_entity_id" UUID,

    CONSTRAINT "dsr_approvals_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_tasks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "type" "dsr_task_type" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "department" TEXT,
    "system_name" TEXT,
    "assignee_id" UUID,
    "status" "dsr_task_status" NOT NULL DEFAULT 'OPEN',
    "due_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "completed_by_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dsr_tasks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_discovery_records" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "task_id" UUID,
    "system_name" TEXT NOT NULL,
    "system_identifier" TEXT,
    "search_criteria_summary" TEXT NOT NULL,
    "result" "dsr_discovery_result" NOT NULL,
    "record_count_estimate" INTEGER,
    "notes" TEXT,
    "is_automated" BOOLEAN NOT NULL DEFAULT false,
    "searched_by_id" UUID NOT NULL,
    "searched_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dsr_discovery_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_fulfillments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "request_type" TEXT NOT NULL,
    "status" "dsr_fulfillment_status" NOT NULL DEFAULT 'NOT_STARTED',
    "checklist" JSONB NOT NULL,
    "completion_notes" TEXT,
    "prepared_by_id" UUID,
    "submitted_for_review_at" TIMESTAMPTZ(6),
    "verified_by_id" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "verification_note" TEXT,
    "exception_legal_basis" TEXT,
    "exception_details" TEXT,
    "exceptions" JSONB NOT NULL DEFAULT '[]',
    "deletion_confirmed_by_id" UUID,
    "deletion_confirmed_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dsr_fulfillments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_evidence" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "category" "dsr_evidence_category" NOT NULL,
    "storage_key" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "description" TEXT,
    "is_subject_deliverable" BOOLEAN NOT NULL DEFAULT false,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by_id" UUID,

    CONSTRAINT "dsr_evidence_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_export_grants" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "evidence_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "max_downloads" INTEGER NOT NULL DEFAULT 3,
    "download_count" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dsr_export_grants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_messages" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "visibility" "dsr_message_visibility" NOT NULL,
    "direction" "dsr_message_direction" NOT NULL,
    "kind" "dsr_message_kind" NOT NULL,
    "body" TEXT NOT NULL,
    "author_id" UUID,
    "author_type" "dsr_actor_type" NOT NULL,
    "delivery_status" "dsr_delivery_status" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "delivered_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dsr_messages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dsr_audit_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID,
    "actor_id" UUID,
    "actor_type" "dsr_actor_type" NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "prev_hash" TEXT,
    "hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dsr_audit_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "dsr_sla_policies_organization_id_is_active_idx" ON "dsr_sla_policies"("organization_id", "is_active");

CREATE UNIQUE INDEX "dsr_sla_policies_organization_id_request_type_jurisdiction_key" ON "dsr_sla_policies"("organization_id", "request_type", "jurisdiction");

CREATE UNIQUE INDEX "dsr_sla_policies_organization_id_id_key" ON "dsr_sla_policies"("organization_id", "id");

CREATE INDEX "dsr_workflows_organization_id_stage_idx" ON "dsr_workflows"("organization_id", "stage");

CREATE INDEX "dsr_workflows_organization_id_sla_status_due_at_idx" ON "dsr_workflows"("organization_id", "sla_status", "due_at");

CREATE UNIQUE INDEX "dsr_workflows_organization_id_request_id_key" ON "dsr_workflows"("organization_id", "request_id");

CREATE UNIQUE INDEX "dsr_workflows_organization_id_id_key" ON "dsr_workflows"("organization_id", "id");

CREATE UNIQUE INDEX "dsr_deadline_extensions_approval_id_key" ON "dsr_deadline_extensions"("approval_id");

CREATE INDEX "dsr_deadline_extensions_organization_id_request_id_idx" ON "dsr_deadline_extensions"("organization_id", "request_id");

CREATE UNIQUE INDEX "dsr_deadline_extensions_organization_id_id_key" ON "dsr_deadline_extensions"("organization_id", "id");

CREATE INDEX "dsr_escalations_organization_id_request_id_idx" ON "dsr_escalations"("organization_id", "request_id");

CREATE UNIQUE INDEX "dsr_escalations_organization_id_id_key" ON "dsr_escalations"("organization_id", "id");

CREATE INDEX "dsr_reminders_status_scheduled_for_idx" ON "dsr_reminders"("status", "scheduled_for");

CREATE INDEX "dsr_reminders_organization_id_request_id_idx" ON "dsr_reminders"("organization_id", "request_id");

CREATE UNIQUE INDEX "dsr_reminders_organization_id_id_key" ON "dsr_reminders"("organization_id", "id");

CREATE INDEX "dsr_approvals_organization_id_request_id_idx" ON "dsr_approvals"("organization_id", "request_id");

CREATE INDEX "dsr_approvals_organization_id_assigned_approver_id_status_idx" ON "dsr_approvals"("organization_id", "assigned_approver_id", "status");

CREATE UNIQUE INDEX "dsr_approvals_organization_id_id_key" ON "dsr_approvals"("organization_id", "id");

CREATE INDEX "dsr_tasks_organization_id_request_id_status_idx" ON "dsr_tasks"("organization_id", "request_id", "status");

CREATE INDEX "dsr_tasks_organization_id_assignee_id_status_idx" ON "dsr_tasks"("organization_id", "assignee_id", "status");

CREATE UNIQUE INDEX "dsr_tasks_organization_id_id_key" ON "dsr_tasks"("organization_id", "id");

CREATE INDEX "dsr_discovery_records_organization_id_request_id_idx" ON "dsr_discovery_records"("organization_id", "request_id");

CREATE UNIQUE INDEX "dsr_discovery_records_organization_id_id_key" ON "dsr_discovery_records"("organization_id", "id");

CREATE UNIQUE INDEX "dsr_fulfillments_organization_id_request_id_key" ON "dsr_fulfillments"("organization_id", "request_id");

CREATE UNIQUE INDEX "dsr_fulfillments_organization_id_id_key" ON "dsr_fulfillments"("organization_id", "id");

CREATE UNIQUE INDEX "dsr_evidence_storage_key_key" ON "dsr_evidence"("storage_key");

CREATE INDEX "dsr_evidence_organization_id_request_id_idx" ON "dsr_evidence"("organization_id", "request_id");

CREATE UNIQUE INDEX "dsr_evidence_organization_id_id_key" ON "dsr_evidence"("organization_id", "id");

CREATE UNIQUE INDEX "dsr_export_grants_token_hash_key" ON "dsr_export_grants"("token_hash");

CREATE INDEX "dsr_export_grants_organization_id_request_id_idx" ON "dsr_export_grants"("organization_id", "request_id");

CREATE UNIQUE INDEX "dsr_export_grants_organization_id_id_key" ON "dsr_export_grants"("organization_id", "id");

CREATE INDEX "dsr_messages_organization_id_request_id_visibility_created__idx" ON "dsr_messages"("organization_id", "request_id", "visibility", "created_at");

CREATE UNIQUE INDEX "dsr_messages_organization_id_id_key" ON "dsr_messages"("organization_id", "id");

CREATE INDEX "dsr_audit_events_organization_id_request_id_created_at_idx" ON "dsr_audit_events"("organization_id", "request_id", "created_at");

CREATE INDEX "dsr_audit_events_organization_id_created_at_idx" ON "dsr_audit_events"("organization_id", "created_at");

CREATE UNIQUE INDEX "dsr_audit_events_organization_id_id_key" ON "dsr_audit_events"("organization_id", "id");

ALTER TABLE "dsr_sla_policies" ADD CONSTRAINT "dsr_sla_policies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_workflows" ADD CONSTRAINT "dsr_workflows_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_workflows" ADD CONSTRAINT "dsr_workflows_organization_id_sla_policy_id_fkey" FOREIGN KEY ("organization_id", "sla_policy_id") REFERENCES "dsr_sla_policies"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_deadline_extensions" ADD CONSTRAINT "dsr_deadline_extensions_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_escalations" ADD CONSTRAINT "dsr_escalations_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_reminders" ADD CONSTRAINT "dsr_reminders_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_approvals" ADD CONSTRAINT "dsr_approvals_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_tasks" ADD CONSTRAINT "dsr_tasks_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_discovery_records" ADD CONSTRAINT "dsr_discovery_records_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_discovery_records" ADD CONSTRAINT "dsr_discovery_records_organization_id_task_id_fkey" FOREIGN KEY ("organization_id", "task_id") REFERENCES "dsr_tasks"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_fulfillments" ADD CONSTRAINT "dsr_fulfillments_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_evidence" ADD CONSTRAINT "dsr_evidence_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_export_grants" ADD CONSTRAINT "dsr_export_grants_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_export_grants" ADD CONSTRAINT "dsr_export_grants_organization_id_evidence_id_fkey" FOREIGN KEY ("organization_id", "evidence_id") REFERENCES "dsr_evidence"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_messages" ADD CONSTRAINT "dsr_messages_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dsr_audit_events" ADD CONSTRAINT "dsr_audit_events_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
