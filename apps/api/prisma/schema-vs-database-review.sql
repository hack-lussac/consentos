-- CreateEnum
CREATE TYPE "dsr_workflow_stage" AS ENUM ('INTAKE_VERIFIED', 'DISCOVERY', 'AWAITING_SUBJECT_INFO', 'FULFILLMENT', 'PENDING_APPROVAL', 'PENDING_REJECTION_APPROVAL', 'APPROVED', 'REJECTED', 'RESPONDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "dsr_sla_status" AS ENUM ('ON_TRACK', 'AT_RISK', 'OVERDUE', 'PAUSED', 'MET', 'BREACHED');

-- CreateEnum
CREATE TYPE "dsr_approval_stage" AS ENUM ('FINAL_RESPONSE', 'REQUEST_REJECTION', 'DEADLINE_EXTENSION', 'ERASURE_EXECUTION', 'EXPORT_RELEASE');

-- CreateEnum
CREATE TYPE "dsr_approval_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "dsr_task_type" AS ENUM ('DISCOVERY', 'FULFILLMENT', 'REVIEW', 'OTHER');

-- CreateEnum
CREATE TYPE "dsr_task_status" AS ENUM ('OPEN', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "dsr_discovery_result" AS ENUM ('NO_DATA_FOUND', 'DATA_FOUND', 'PARTIAL', 'ERROR');

-- CreateEnum
CREATE TYPE "dsr_fulfillment_status" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'PENDING_REVIEW', 'VERIFIED', 'COMPLETED', 'EXCEPTION');

-- CreateEnum
CREATE TYPE "dsr_extension_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "dsr_message_visibility" AS ENUM ('INTERNAL', 'SUBJECT_VISIBLE');

-- CreateEnum
CREATE TYPE "dsr_message_direction" AS ENUM ('INBOUND', 'OUTBOUND', 'INTERNAL');

-- CreateEnum
CREATE TYPE "dsr_message_kind" AS ENUM ('COMMENT', 'REVIEWER_NOTE', 'SUBJECT_MESSAGE', 'INFO_REQUEST', 'STATUS_UPDATE', 'EXTENSION_NOTICE', 'COMPLETION_NOTICE', 'REJECTION_NOTICE');

-- CreateEnum
CREATE TYPE "dsr_delivery_status" AS ENUM ('NOT_APPLICABLE', 'QUEUED', 'SENT', 'FAILED', 'NOT_CONFIGURED');

-- CreateEnum
CREATE TYPE "dsr_evidence_category" AS ENUM ('APPROVAL', 'FULFILLMENT', 'EXPORT', 'DELETION', 'DISCOVERY', 'COMMUNICATION', 'OTHER');

-- CreateEnum
CREATE TYPE "dsr_reminder_status" AS ENUM ('SCHEDULED', 'SENT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "dsr_actor_type" AS ENUM ('USER', 'SYSTEM', 'DATA_SUBJECT');

-- DropForeignKey
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_created_by_fkey";

-- DropForeignKey
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "compliance_activity_events" DROP CONSTRAINT "compliance_activity_events_actor_user_id_fkey";

-- DropForeignKey
ALTER TABLE "compliance_activity_events" DROP CONSTRAINT "compliance_activity_events_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "compliance_assessment_approvals" DROP CONSTRAINT "compliance_assessment_approva_organization_id_assessment_i_fkey";

-- DropForeignKey
ALTER TABLE "compliance_assessment_approvals" DROP CONSTRAINT "compliance_assessment_approvals_decided_by_fkey";

-- DropForeignKey
ALTER TABLE "compliance_assessment_approvals" DROP CONSTRAINT "compliance_assessment_approvals_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "compliance_assessment_controls" DROP CONSTRAINT "compliance_assessment_control_organization_id_assessment_i_fkey";

-- DropForeignKey
ALTER TABLE "compliance_assessment_controls" DROP CONSTRAINT "compliance_assessment_control_organization_id_owner_user_i_fkey";

-- DropForeignKey
ALTER TABLE "compliance_assessment_controls" DROP CONSTRAINT "compliance_assessment_controls_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "compliance_assessment_controls" DROP CONSTRAINT "compliance_assessment_controls_updated_by_fkey";

-- DropForeignKey
ALTER TABLE "compliance_assessments" DROP CONSTRAINT "compliance_assessments_approved_by_fkey";

-- DropForeignKey
ALTER TABLE "compliance_assessments" DROP CONSTRAINT "compliance_assessments_created_by_fkey";

-- DropForeignKey
ALTER TABLE "compliance_assessments" DROP CONSTRAINT "compliance_assessments_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "compliance_evidence" DROP CONSTRAINT "compliance_evidence_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "compliance_evidence" DROP CONSTRAINT "compliance_evidence_uploaded_by_fkey";

-- DropForeignKey
ALTER TABLE "compliance_findings" DROP CONSTRAINT "compliance_findings_created_by_fkey";

-- DropForeignKey
ALTER TABLE "compliance_findings" DROP CONSTRAINT "compliance_findings_organization_id_assessment_id_fkey";

-- DropForeignKey
ALTER TABLE "compliance_findings" DROP CONSTRAINT "compliance_findings_organization_id_owner_user_id_fkey";

-- DropForeignKey
ALTER TABLE "cookie_inventory" DROP CONSTRAINT "cookie_inventory_scan_fk";

-- DropForeignKey
ALTER TABLE "cookie_inventory" DROP CONSTRAINT "cookie_inventory_website_fk";

-- DropForeignKey
ALTER TABLE "cookie_scan_results" DROP CONSTRAINT "cookie_scan_results_cookie_id_fkey";

-- DropForeignKey
ALTER TABLE "cookie_scan_results" DROP CONSTRAINT "cookie_scan_results_org_scan_fk";

-- DropForeignKey
ALTER TABLE "cookie_scan_results" DROP CONSTRAINT "cookie_scan_results_scan_id_fkey";

-- DropForeignKey
ALTER TABLE "cookie_scans" DROP CONSTRAINT "cookie_scans_website_fk";

-- DropForeignKey
ALTER TABLE "dpia_assessments" DROP CONSTRAINT "dpia_assessments_activity_fk";

-- DropForeignKey
ALTER TABLE "dpia_assessments" DROP CONSTRAINT "dpia_assessments_created_by_fkey";

-- DropForeignKey
ALTER TABLE "dpia_assessments" DROP CONSTRAINT "dpia_assessments_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "privacy_identity_verification_attempts" DROP CONSTRAINT "privacy_identity_attempt_request_fk";

-- DropForeignKey
ALTER TABLE "privacy_identity_verification_attempts" DROP CONSTRAINT "privacy_identity_verification_attempts_submitted_by_fkey";

-- DropForeignKey
ALTER TABLE "privacy_identity_verification_decisions" DROP CONSTRAINT "privacy_identity_decision_attempt_fk";

-- DropForeignKey
ALTER TABLE "privacy_identity_verification_decisions" DROP CONSTRAINT "privacy_identity_verification_decisions_reviewer_user_id_fkey";

-- DropForeignKey
ALTER TABLE "privacy_request_comments" DROP CONSTRAINT "privacy_request_comments_author_user_id_fkey";

-- DropForeignKey
ALTER TABLE "privacy_request_comments" DROP CONSTRAINT "privacy_request_comments_organization_id_request_id_fkey";

-- DropForeignKey
ALTER TABLE "privacy_request_events" DROP CONSTRAINT "privacy_request_events_actor_user_id_fkey";

-- DropForeignKey
ALTER TABLE "privacy_request_events" DROP CONSTRAINT "privacy_request_events_organization_id_request_id_fkey";

-- DropForeignKey
ALTER TABLE "privacy_requests" DROP CONSTRAINT "privacy_requests_assignee_membership_fk";

-- DropForeignKey
ALTER TABLE "privacy_requests" DROP CONSTRAINT "privacy_requests_created_by_fkey";

-- DropForeignKey
ALTER TABLE "privacy_requests" DROP CONSTRAINT "privacy_requests_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "privacy_risks" DROP CONSTRAINT "privacy_risks_created_by_fkey";

-- DropForeignKey
ALTER TABLE "privacy_risks" DROP CONSTRAINT "privacy_risks_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "privacy_risks" DROP CONSTRAINT "privacy_risks_organization_id_owner_user_id_fkey";

-- DropForeignKey
ALTER TABLE "processing_activities" DROP CONSTRAINT "processing_activities_created_by_fkey";

-- DropForeignKey
ALTER TABLE "processing_activities" DROP CONSTRAINT "processing_activities_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "processing_activities" DROP CONSTRAINT "processing_activities_organization_id_owner_user_id_fkey";

-- DropForeignKey
ALTER TABLE "webhook_deliveries" DROP CONSTRAINT "webhook_deliveries_organization_id_endpoint_id_fkey";

-- DropForeignKey
ALTER TABLE "webhook_deliveries" DROP CONSTRAINT "webhook_deliveries_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "webhook_endpoints" DROP CONSTRAINT "webhook_endpoints_created_by_fkey";

-- DropForeignKey
ALTER TABLE "webhook_endpoints" DROP CONSTRAINT "webhook_endpoints_organization_id_fkey";

-- DropIndex
DROP INDEX "privacy_requests_org_email_idx";

-- DropIndex
DROP INDEX "webhook_deliveries_org_created_idx";

-- AlterTable
ALTER TABLE "api_keys" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "compliance_activity_events" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "compliance_assessment_approvals" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "compliance_assessment_controls" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "compliance_assessments" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "compliance_evidence" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "compliance_findings" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "dpia_assessments" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "privacy_request_comments" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "privacy_request_events" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "privacy_requests" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "privacy_risks" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "processing_activities" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "webhook_deliveries" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "webhook_endpoints" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateIndex
CREATE INDEX "dsr_sla_policies_organization_id_is_active_idx" ON "dsr_sla_policies"("organization_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_sla_policies_organization_id_request_type_jurisdiction_key" ON "dsr_sla_policies"("organization_id", "request_type", "jurisdiction");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_sla_policies_organization_id_id_key" ON "dsr_sla_policies"("organization_id", "id");

-- CreateIndex
CREATE INDEX "dsr_workflows_organization_id_stage_idx" ON "dsr_workflows"("organization_id", "stage");

-- CreateIndex
CREATE INDEX "dsr_workflows_organization_id_sla_status_due_at_idx" ON "dsr_workflows"("organization_id", "sla_status", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_workflows_organization_id_request_id_key" ON "dsr_workflows"("organization_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_workflows_organization_id_id_key" ON "dsr_workflows"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_deadline_extensions_approval_id_key" ON "dsr_deadline_extensions"("approval_id");

-- CreateIndex
CREATE INDEX "dsr_deadline_extensions_organization_id_request_id_idx" ON "dsr_deadline_extensions"("organization_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_deadline_extensions_organization_id_id_key" ON "dsr_deadline_extensions"("organization_id", "id");

-- CreateIndex
CREATE INDEX "dsr_escalations_organization_id_request_id_idx" ON "dsr_escalations"("organization_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_escalations_organization_id_id_key" ON "dsr_escalations"("organization_id", "id");

-- CreateIndex
CREATE INDEX "dsr_reminders_status_scheduled_for_idx" ON "dsr_reminders"("status", "scheduled_for");

-- CreateIndex
CREATE INDEX "dsr_reminders_organization_id_request_id_idx" ON "dsr_reminders"("organization_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_reminders_organization_id_id_key" ON "dsr_reminders"("organization_id", "id");

-- CreateIndex
CREATE INDEX "dsr_approvals_organization_id_request_id_idx" ON "dsr_approvals"("organization_id", "request_id");

-- CreateIndex
CREATE INDEX "dsr_approvals_organization_id_assigned_approver_id_status_idx" ON "dsr_approvals"("organization_id", "assigned_approver_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_approvals_organization_id_id_key" ON "dsr_approvals"("organization_id", "id");

-- CreateIndex
CREATE INDEX "dsr_tasks_organization_id_request_id_status_idx" ON "dsr_tasks"("organization_id", "request_id", "status");

-- CreateIndex
CREATE INDEX "dsr_tasks_organization_id_assignee_id_status_idx" ON "dsr_tasks"("organization_id", "assignee_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_tasks_organization_id_id_key" ON "dsr_tasks"("organization_id", "id");

-- CreateIndex
CREATE INDEX "dsr_discovery_records_organization_id_request_id_idx" ON "dsr_discovery_records"("organization_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_discovery_records_organization_id_id_key" ON "dsr_discovery_records"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_fulfillments_organization_id_request_id_key" ON "dsr_fulfillments"("organization_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_fulfillments_organization_id_id_key" ON "dsr_fulfillments"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_evidence_storage_key_key" ON "dsr_evidence"("storage_key");

-- CreateIndex
CREATE INDEX "dsr_evidence_organization_id_request_id_idx" ON "dsr_evidence"("organization_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_evidence_organization_id_id_key" ON "dsr_evidence"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_export_grants_token_hash_key" ON "dsr_export_grants"("token_hash");

-- CreateIndex
CREATE INDEX "dsr_export_grants_organization_id_request_id_idx" ON "dsr_export_grants"("organization_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_export_grants_organization_id_id_key" ON "dsr_export_grants"("organization_id", "id");

-- CreateIndex
CREATE INDEX "dsr_messages_organization_id_request_id_visibility_created__idx" ON "dsr_messages"("organization_id", "request_id", "visibility", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_messages_organization_id_id_key" ON "dsr_messages"("organization_id", "id");

-- CreateIndex
CREATE INDEX "dsr_audit_events_organization_id_request_id_created_at_idx" ON "dsr_audit_events"("organization_id", "request_id", "created_at");

-- CreateIndex
CREATE INDEX "dsr_audit_events_organization_id_created_at_idx" ON "dsr_audit_events"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "dsr_audit_events_organization_id_id_key" ON "dsr_audit_events"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "privacy_identity_decision_attempt_unique" ON "privacy_identity_verification_decisions"("verification_id");

-- CreateIndex
CREATE INDEX "webhook_deliveries_organization_id_status_next_attempt_at_idx" ON "webhook_deliveries"("organization_id", "status", "next_attempt_at");

-- AddForeignKey
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_organization_id_assigned_to_fkey" FOREIGN KEY ("organization_id", "assigned_to") REFERENCES "memberships"("organization_id", "user_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_request_events" ADD CONSTRAINT "privacy_request_events_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_request_events" ADD CONSTRAINT "privacy_request_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_request_comments" ADD CONSTRAINT "privacy_request_comments_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_request_comments" ADD CONSTRAINT "privacy_request_comments_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_organization_id_endpoint_id_fkey" FOREIGN KEY ("organization_id", "endpoint_id") REFERENCES "webhook_endpoints"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_sla_policies" ADD CONSTRAINT "dsr_sla_policies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_workflows" ADD CONSTRAINT "dsr_workflows_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_workflows" ADD CONSTRAINT "dsr_workflows_organization_id_sla_policy_id_fkey" FOREIGN KEY ("organization_id", "sla_policy_id") REFERENCES "dsr_sla_policies"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_deadline_extensions" ADD CONSTRAINT "dsr_deadline_extensions_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_escalations" ADD CONSTRAINT "dsr_escalations_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_reminders" ADD CONSTRAINT "dsr_reminders_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_approvals" ADD CONSTRAINT "dsr_approvals_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_tasks" ADD CONSTRAINT "dsr_tasks_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_discovery_records" ADD CONSTRAINT "dsr_discovery_records_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_discovery_records" ADD CONSTRAINT "dsr_discovery_records_organization_id_task_id_fkey" FOREIGN KEY ("organization_id", "task_id") REFERENCES "dsr_tasks"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_fulfillments" ADD CONSTRAINT "dsr_fulfillments_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_evidence" ADD CONSTRAINT "dsr_evidence_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_export_grants" ADD CONSTRAINT "dsr_export_grants_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_export_grants" ADD CONSTRAINT "dsr_export_grants_organization_id_evidence_id_fkey" FOREIGN KEY ("organization_id", "evidence_id") REFERENCES "dsr_evidence"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_messages" ADD CONSTRAINT "dsr_messages_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dsr_audit_events" ADD CONSTRAINT "dsr_audit_events_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cookie_scans" ADD CONSTRAINT "cookie_scans_organization_id_website_id_fkey" FOREIGN KEY ("organization_id", "website_id") REFERENCES "websites"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cookie_inventory" ADD CONSTRAINT "cookie_inventory_organization_id_website_id_fkey" FOREIGN KEY ("organization_id", "website_id") REFERENCES "websites"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cookie_inventory" ADD CONSTRAINT "cookie_inventory_last_scan_id_fkey" FOREIGN KEY ("last_scan_id") REFERENCES "cookie_scans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cookie_scan_results" ADD CONSTRAINT "cookie_scan_results_organization_id_scan_id_fkey" FOREIGN KEY ("organization_id", "scan_id") REFERENCES "cookie_scans"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_identity_verification_attempts" ADD CONSTRAINT "privacy_identity_verification_attempts_organization_id_req_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "privacy_requests"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_identity_verification_attempts" ADD CONSTRAINT "privacy_identity_verification_attempts_submitted_by_fkey" FOREIGN KEY ("submitted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_identity_verification_decisions" ADD CONSTRAINT "privacy_identity_verification_decisions_organization_id_ve_fkey" FOREIGN KEY ("organization_id", "verification_id") REFERENCES "privacy_identity_verification_attempts"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_identity_verification_decisions" ADD CONSTRAINT "privacy_identity_verification_decisions_reviewer_user_id_fkey" FOREIGN KEY ("reviewer_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "api_keys_org_created_idx" RENAME TO "api_keys_organization_id_created_at_idx";

-- RenameIndex
ALTER INDEX "compliance_activity_events_entity_idx" RENAME TO "compliance_activity_events_organization_id_entity_type_enti_idx";

-- RenameIndex
ALTER INDEX "compliance_assessment_approvals_idx" RENAME TO "compliance_assessment_approvals_organization_id_assessment__idx";

-- RenameIndex
ALTER INDEX "compliance_assessments_org_status_idx" RENAME TO "compliance_assessments_organization_id_status_due_at_idx";

-- RenameIndex
ALTER INDEX "compliance_evidence_entity_idx" RENAME TO "compliance_evidence_organization_id_entity_type_entity_id_c_idx";

-- RenameIndex
ALTER INDEX "compliance_findings_assessment_idx" RENAME TO "compliance_findings_organization_id_assessment_id_status_idx";

-- RenameIndex
ALTER INDEX "dpia_assessments_org_status_idx" RENAME TO "dpia_assessments_organization_id_status_updated_at_idx";

-- RenameIndex
ALTER INDEX "privacy_identity_decision_attempt_unique" RENAME TO "privacy_identity_verification_decisions_organization_id_ver_key";

-- RenameIndex
ALTER INDEX "privacy_request_comments_request_idx" RENAME TO "privacy_request_comments_organization_id_request_id_created_idx";

-- RenameIndex
ALTER INDEX "privacy_request_events_request_idx" RENAME TO "privacy_request_events_organization_id_request_id_created_a_idx";

-- RenameIndex
ALTER INDEX "privacy_requests_org_id_unique" RENAME TO "privacy_requests_organization_id_id_key";

-- RenameIndex
ALTER INDEX "privacy_requests_org_status_created_idx" RENAME TO "privacy_requests_organization_id_status_created_at_idx";

-- RenameIndex
ALTER INDEX "privacy_risks_org_score_idx" RENAME TO "privacy_risks_organization_id_risk_score_status_idx";

-- RenameIndex
ALTER INDEX "processing_activities_org_status_idx" RENAME TO "processing_activities_organization_id_status_updated_at_idx";

-- RenameIndex
ALTER INDEX "webhook_endpoints_org_active_idx" RENAME TO "webhook_endpoints_organization_id_is_active_idx";
