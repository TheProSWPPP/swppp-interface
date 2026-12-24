-- Existing-customer manual outreach differentiation on sdr_lead_state + non-spammy digest ledger.
-- Safe and idempotent: all automatic email sending stays OFF by default (SDR_CUSTOMER_MANUAL_DIGEST_ENABLED != 'true').

ALTER TABLE sdr_lead_state ADD COLUMN IF NOT EXISTS is_customer BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sdr_lead_state ADD COLUMN IF NOT EXISTS customer_matched_on TEXT;
ALTER TABLE sdr_lead_state ADD COLUMN IF NOT EXISTS customer_org_name TEXT;
ALTER TABLE sdr_lead_state ADD COLUMN IF NOT EXISTS customer_checked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_sdr_lead_state_customer_clear
  ON sdr_lead_state (lead_score DESC NULLS LAST)
  WHERE is_customer = TRUE AND outreach_status = 'clear';

CREATE TABLE IF NOT EXISTS sdr_customer_manual_notices (
  id BIGSERIAL PRIMARY KEY,
  company_id TEXT NOT NULL,
  pipedrive_lead_id TEXT NOT NULL,
  recipient TEXT NOT NULL,
  import_job_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('claimed', 'sent', 'uncertain', 'failed')),
  message_id TEXT,
  provider_id TEXT,
  sender TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  UNIQUE (company_id, pipedrive_lead_id, recipient)
);

CREATE INDEX IF NOT EXISTS idx_sdr_customer_manual_notices_recipient
  ON sdr_customer_manual_notices (company_id, recipient, state);

ALTER TABLE sdr_settings ADD COLUMN IF NOT EXISTS customer_manual_digest_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sdr_settings ADD COLUMN IF NOT EXISTS customer_manual_digest_recipient TEXT;
ALTER TABLE sdr_settings ADD COLUMN IF NOT EXISTS customer_manual_digest_sender TEXT;
ALTER TABLE sdr_settings ADD COLUMN IF NOT EXISTS customer_manual_pipedrive_filter_url TEXT;
