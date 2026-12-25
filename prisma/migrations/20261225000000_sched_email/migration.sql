-- One row per email the app sends to a candidate: its status for the recruiter, the mail service's
-- receipt, and the candidate's link in encrypted form so a retry or a later email can carry the same
-- link. The invitation itself stores only the hash of its secret.
CREATE SCHEMA IF NOT EXISTS email;
CREATE TABLE email."EmailDelivery" (
 id uuid PRIMARY KEY DEFAULT uuidv7(), "organisationId" uuid NOT NULL REFERENCES core."Organisation"(id) ON DELETE RESTRICT,
 kind text NOT NULL,
 -- The candidates module owns these rows, so there are no foreign keys to them.
 "candidateId" uuid NOT NULL, "invitationId" uuid NOT NULL, "sessionId" uuid,
 "retryKey" text NOT NULL, "deliveryStatus" text NOT NULL DEFAULT 'queued', "failureReason" text,
 attempts integer NOT NULL DEFAULT 0,
 -- AES-256-GCM under EMAIL_DELIVERY_KEY: the link and, after an unclear try, the request to repeat. Null once no further email needs the link.
 "linkCipher" text, "linkExpiresAtUtc" timestamptz(3) NOT NULL,
 "providerReceipt" text, "sentAtUtc" timestamptz(3),
 -- The first try the mail service gave no clear answer to. A repeat is safe only for a day after it.
 "firstUnclearAtUtc" timestamptz(3),
 "createdAtUtc" timestamptz(3) NOT NULL DEFAULT now(), "updatedAtUtc" timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT "EmailDelivery_retryKey_key" UNIQUE ("organisationId", "retryKey"),
 CONSTRAINT "EmailDelivery_kind_allowed" CHECK (kind IN ('invite','booking_confirmation','reminder')),
 CONSTRAINT "EmailDelivery_retryKey_length" CHECK (char_length("retryKey") BETWEEN 8 AND 200),
 CONSTRAINT "EmailDelivery_deliveryStatus_allowed" CHECK ("deliveryStatus" IN ('queued','sent','failed')),
 CONSTRAINT "EmailDelivery_failureReason_allowed" CHECK ("failureReason" IN ('rejected','setup','unavailable','expired','unreadable','unconfirmed')),
 CONSTRAINT "EmailDelivery_failed_has_reason" CHECK (("deliveryStatus"='failed') = ("failureReason" IS NOT NULL)),
 CONSTRAINT "EmailDelivery_sent_has_time" CHECK (("deliveryStatus"='sent') = ("sentAtUtc" IS NOT NULL)),
 CONSTRAINT "EmailDelivery_attempts_positive" CHECK (attempts >= 0)
);
CREATE INDEX "idx_EmailDelivery_organisationId_fk" ON email."EmailDelivery" ("organisationId");
-- The candidate list reads each candidate's latest delivery.
CREATE INDEX "idx_EmailDelivery_candidate" ON email."EmailDelivery" ("organisationId", "candidateId", "createdAtUtc" DESC, id DESC);
-- The daily sweep removes link material that has passed its expiry.
CREATE INDEX "idx_EmailDelivery_linkExpiresAtUtc" ON email."EmailDelivery" ("linkExpiresAtUtc") WHERE "linkCipher" IS NOT NULL;
CREATE TRIGGER "EmailDelivery_set_updated_at" BEFORE UPDATE ON email."EmailDelivery" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
