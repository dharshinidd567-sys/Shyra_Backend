-- SHYRA loyalty - initial schema (MySQL 8). Multi-shop ready; soft deletes where appropriate.
-- Ids are UUID strings (CHAR(36)); timestamps are DATETIME(3) stored in UTC.

CREATE TABLE shops (
  id                  CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  slug                VARCHAR(255) NOT NULL UNIQUE,
  name                VARCHAR(255) NOT NULL,
  tagline             VARCHAR(255),
  logo_url            TEXT,
  contact_phone       VARCHAR(255),
  contact_email       VARCHAR(255),
  address             TEXT,
  currency            VARCHAR(255) NOT NULL DEFAULT 'INR',
  timezone            VARCHAR(255) NOT NULL DEFAULT 'Asia/Kolkata',
  stamps_per_purchase INT NOT NULL DEFAULT 1,
  min_purchase_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  card_total_stamps   INT NOT NULL DEFAULT 10,
  brand_color         VARCHAR(255) NOT NULL DEFAULT '#8E5BD0',
  created_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at          DATETIME(3),
  CONSTRAINT shops_slug_chk CHECK (slug REGEXP '^[a-z0-9-]{2,40}$'),
  CONSTRAINT shops_name_chk CHECK (CHAR_LENGTH(TRIM(name)) > 0),
  CONSTRAINT shops_stamps_chk CHECK (stamps_per_purchase >= 1),
  CONSTRAINT shops_min_chk CHECK (min_purchase_amount >= 0),
  CONSTRAINT shops_card_chk CHECK (card_total_stamps BETWEEN 1 AND 50),
  CONSTRAINT shops_color_chk CHECK (brand_color REGEXP '^#[0-9A-Fa-f]{6}$')
) DEFAULT CHARSET utf8mb4;

CREATE TABLE users (
  id                CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  full_name         VARCHAR(255) NOT NULL DEFAULT '',
  phone             VARCHAR(255) UNIQUE,
  email             VARCHAR(255) UNIQUE,
  password_hash     VARCHAR(255),
  google_sub        VARCHAR(255) UNIQUE,
  phone_verified_at DATETIME(3),
  status            VARCHAR(255) NOT NULL DEFAULT 'active',
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at        DATETIME(3),
  CONSTRAINT users_phone_chk CHECK (phone IS NULL OR phone REGEXP '^\\+[0-9]{8,15}$'),
  CONSTRAINT users_status_chk CHECK (status IN ('active','disabled')),
  CONSTRAINT users_contact_chk CHECK (phone IS NOT NULL OR email IS NOT NULL OR google_sub IS NOT NULL)
) DEFAULT CHARSET utf8mb4;

CREATE TABLE shop_admins (
  id         CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  user_id    CHAR(36) NOT NULL,
  shop_id    CHAR(36) NOT NULL,
  role       VARCHAR(255) NOT NULL DEFAULT 'staff',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3),
  UNIQUE KEY shop_admins_user_id_shop_id_key (user_id, shop_id),
  KEY shop_admins_shop_id_idx (shop_id),
  CONSTRAINT shop_admins_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT shop_admins_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
  CONSTRAINT shop_admins_role_chk CHECK (role IN ('owner','staff'))
) DEFAULT CHARSET utf8mb4;

CREATE TABLE customers (
  id            CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  shop_id       CHAR(36) NOT NULL,
  user_id       CHAR(36) NOT NULL,
  customer_code VARCHAR(255) NOT NULL,
  qr_token      VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE, -- opaque random token, case-sensitive
  stamp_balance INT NOT NULL DEFAULT 0,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at    DATETIME(3),
  UNIQUE KEY customers_shop_id_user_id_key (shop_id, user_id),
  UNIQUE KEY customers_shop_id_customer_code_key (shop_id, customer_code),
  KEY customers_shop_id_created_at_idx (shop_id, created_at DESC),
  CONSTRAINT customers_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
  CONSTRAINT customers_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT customers_balance_chk CHECK (stamp_balance >= 0)
) DEFAULT CHARSET utf8mb4;

CREATE TABLE purchases (
  id                  CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  shop_id             CHAR(36) NOT NULL,
  customer_id         CHAR(36) NOT NULL,
  amount              DECIMAL(12,2) NOT NULL,
  stamps_awarded      INT NOT NULL,
  idempotency_key     VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  note                TEXT,
  -- Payment verification metadata. Today 'manual'; a future gateway/UPI webhook sets 'gateway'.
  payment_method      VARCHAR(255) NOT NULL DEFAULT 'upi',
  verification_source VARCHAR(255) NOT NULL DEFAULT 'manual',
  payment_reference   VARCHAR(255),
  status              VARCHAR(255) NOT NULL DEFAULT 'completed',
  created_by          CHAR(36) NOT NULL,
  created_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  voided_at           DATETIME(3),
  voided_by           CHAR(36),
  void_reason         TEXT,
  UNIQUE KEY purchases_shop_id_idempotency_key_key (shop_id, idempotency_key),
  KEY purchases_customer_id_created_at_idx (customer_id, created_at DESC),
  KEY purchases_shop_id_created_at_idx (shop_id, created_at DESC),
  CONSTRAINT purchases_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
  CONSTRAINT purchases_customer_fk FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  CONSTRAINT purchases_created_by_fk FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT purchases_voided_by_fk FOREIGN KEY (voided_by) REFERENCES users(id),
  CONSTRAINT purchases_amount_chk CHECK (amount > 0),
  CONSTRAINT purchases_stamps_chk CHECK (stamps_awarded >= 0),
  CONSTRAINT purchases_key_chk CHECK (CHAR_LENGTH(idempotency_key) BETWEEN 8 AND 100),
  CONSTRAINT purchases_source_chk CHECK (verification_source IN ('manual','gateway')),
  CONSTRAINT purchases_status_chk CHECK (status IN ('completed','voided'))
) DEFAULT CHARSET utf8mb4;

-- Append-only stamp ledger.
CREATE TABLE stamp_transactions (
  id            CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  shop_id       CHAR(36) NOT NULL,
  customer_id   CHAR(36) NOT NULL,
  purchase_id   CHAR(36),
  type          VARCHAR(255) NOT NULL,
  stamps        INT NOT NULL,
  balance_after INT NOT NULL,
  reason        VARCHAR(255),
  created_by    CHAR(36) NOT NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY stamp_transactions_customer_id_created_at_idx (customer_id, created_at DESC),
  KEY stamp_transactions_shop_id_created_at_idx (shop_id, created_at DESC),
  KEY stamp_transactions_purchase_idx (purchase_id),
  CONSTRAINT stamp_tx_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
  CONSTRAINT stamp_tx_customer_fk FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  CONSTRAINT stamp_tx_purchase_fk FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE SET NULL,
  CONSTRAINT stamp_tx_created_by_fk FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT stamp_tx_type_chk CHECK (type IN ('earn','void','adjust')),
  CONSTRAINT stamp_tx_stamps_chk CHECK (stamps <> 0),
  CONSTRAINT stamp_tx_balance_chk CHECK (balance_after >= 0)
) DEFAULT CHARSET utf8mb4;

CREATE TABLE reward_milestones (
  id              CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  shop_id         CHAR(36) NOT NULL,
  stamps_required INT NOT NULL,
  title           VARCHAR(255) NOT NULL,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at      DATETIME(3),
  -- MySQL has no partial unique index: this generated column is NULL for soft-deleted rows,
  -- so UNIQUE(shop_id, live_stamps) only constrains live milestones.
  live_stamps     INT GENERATED ALWAYS AS (IF(deleted_at IS NULL, stamps_required, NULL)) STORED,
  UNIQUE KEY reward_milestones_live_unique (shop_id, live_stamps),
  CONSTRAINT milestones_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
  CONSTRAINT milestones_stamps_chk CHECK (stamps_required >= 1),
  CONSTRAINT milestones_title_chk CHECK (CHAR_LENGTH(TRIM(title)) > 0)
) DEFAULT CHARSET utf8mb4;

-- Gifts offered at a milestone.
CREATE TABLE rewards (
  id           CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  shop_id      CHAR(36) NOT NULL,
  milestone_id CHAR(36) NOT NULL,
  name         VARCHAR(255) NOT NULL,
  description  TEXT,
  image_url    TEXT,
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at   DATETIME(3),
  KEY rewards_shop_id_idx (shop_id),
  KEY rewards_milestone_id_idx (milestone_id),
  CONSTRAINT rewards_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
  CONSTRAINT rewards_milestone_fk FOREIGN KEY (milestone_id) REFERENCES reward_milestones(id) ON DELETE RESTRICT,
  CONSTRAINT rewards_name_chk CHECK (CHAR_LENGTH(TRIM(name)) > 0)
) DEFAULT CHARSET utf8mb4;

CREATE TABLE reward_redemptions (
  id                   CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  shop_id              CHAR(36) NOT NULL,
  customer_id          CHAR(36) NOT NULL,
  milestone_id         CHAR(36) NOT NULL,
  reward_id            CHAR(36) NOT NULL,
  stamps_at_redemption INT NOT NULL,
  redeemed_by          CHAR(36) NOT NULL,
  redeemed_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY reward_redemptions_customer_id_milestone_id_key (customer_id, milestone_id), -- one per milestone, enforced by the DB
  KEY reward_redemptions_shop_id_redeemed_at_idx (shop_id, redeemed_at DESC),
  KEY redemptions_milestone_idx (milestone_id),
  KEY redemptions_reward_idx (reward_id),
  CONSTRAINT redemptions_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
  CONSTRAINT redemptions_customer_fk FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  CONSTRAINT redemptions_milestone_fk FOREIGN KEY (milestone_id) REFERENCES reward_milestones(id) ON DELETE RESTRICT,
  CONSTRAINT redemptions_reward_fk FOREIGN KEY (reward_id) REFERENCES rewards(id) ON DELETE RESTRICT,
  CONSTRAINT redemptions_by_fk FOREIGN KEY (redeemed_by) REFERENCES users(id)
) DEFAULT CHARSET utf8mb4;

CREATE TABLE otp_verifications (
  id          CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  phone       VARCHAR(255) NOT NULL,
  code_hash   VARCHAR(255) NOT NULL,
  purpose     VARCHAR(255) NOT NULL,
  attempts    INT NOT NULL DEFAULT 0,
  expires_at  DATETIME(3) NOT NULL,
  verified_at DATETIME(3),
  ip          VARCHAR(255),
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY otp_verifications_phone_created_at_idx (phone, created_at DESC),
  CONSTRAINT otp_purpose_chk CHECK (purpose IN ('register','login'))
) DEFAULT CHARSET utf8mb4;

CREATE TABLE audit_logs (
  id          CHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  shop_id     CHAR(36),
  actor_id    CHAR(36),
  action      VARCHAR(255) NOT NULL,
  entity_type VARCHAR(255) NOT NULL,
  entity_id   CHAR(36),
  details     JSON NOT NULL,
  ip          VARCHAR(255),
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY audit_logs_shop_id_created_at_idx (shop_id, created_at DESC),
  KEY audit_logs_actor_id_created_at_idx (actor_id, created_at DESC),
  CONSTRAINT audit_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
  CONSTRAINT audit_actor_fk FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) DEFAULT CHARSET utf8mb4;

-- Ledger and audit log are immutable.
CREATE TRIGGER stamp_tx_no_update BEFORE UPDATE ON stamp_transactions FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'append_only';
CREATE TRIGGER stamp_tx_no_delete BEFORE DELETE ON stamp_transactions FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'append_only';
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_logs FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'append_only';
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_logs FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'append_only';
