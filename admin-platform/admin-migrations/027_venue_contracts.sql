-- Operational CRM only. No changes to guest, POS, company or onboarding grants.
BEGIN;

CREATE TABLE IF NOT EXISTS admin_venue_contracts (
  id UUID PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  venue_id BIGINT NOT NULL REFERENCES venues(id),
  legacy_bar_id BIGINT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL CHECK (ends_at > starts_at),
  created_by BIGINT NOT NULL REFERENCES admin_accounts(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_venue_contract_current
  ON admin_venue_contracts(venue_id) WHERE revoked_at IS NULL;

-- Only an accepted invitation is a grant. Its own expiry limits redemption,
-- never the length of service or the number of logins afterwards.
CREATE TABLE IF NOT EXISTS admin_venue_invitations (
  id UUID PRIMARY KEY,
  contract_id UUID NOT NULL REFERENCES admin_venue_contracts(id),
  recipient_email TEXT NOT NULL,
  recipient_admin_id BIGINT REFERENCES admin_accounts(id),
  token_hash TEXT NOT NULL UNIQUE,
  code_hash TEXT NOT NULL,
  created_by BIGINT NOT NULL REFERENCES admin_accounts(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  admin_id BIGINT REFERENCES admin_accounts(id),
  revoked_at TIMESTAMPTZ,
  CHECK (recipient_admin_id IS NULL OR admin_id IS NULL OR recipient_admin_id = admin_id),
  CHECK ((accepted_at IS NULL) = (admin_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_venue_owner_per_contract
  ON admin_venue_invitations(admin_id, contract_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS admin_venue_invitation_account
  ON admin_venue_invitations(admin_id) WHERE admin_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS admin_venue_invitation_contract
  ON admin_venue_invitations(contract_id);

-- Owner-supplied business contacts are shared across that owner's venues.
CREATE TABLE IF NOT EXISTS admin_venue_owner_contacts (
  admin_id BIGINT PRIMARY KEY REFERENCES admin_accounts(id) ON DELETE CASCADE,
  phone TEXT,
  telegram TEXT,
  vk TEXT
);

CREATE OR REPLACE VIEW admin_active_venue_contracts AS
  SELECT s.* FROM admin_venue_contracts s
  JOIN venues v ON v.id=s.venue_id AND v.company_id=s.company_id
    AND v.legacy_bar_id IS NOT DISTINCT FROM s.legacy_bar_id
  WHERE s.revoked_at IS NULL AND s.starts_at<=NOW() AND NOW()<s.ends_at;

COMMIT;
