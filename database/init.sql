-- ============================================================
-- SoulSpace Central System — Database Schema
-- ไฟล์นี้ใช้สำหรับสร้างตารางฐานข้อมูลทั้งหมดใน MySQL
-- รันคำสั่ง: mysql -u root -p < database/init.sql
-- ============================================================

-- สร้างฐานข้อมูลหลัก (ถ้ายังไม่มี)
CREATE DATABASE IF NOT EXISTS soulspace
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE soulspace;

-- ============================================================
-- ตาราง: players
-- เก็บข้อมูลผู้เล่นทั้ง Java (UUID) และ Bedrock (XUID)
-- ============================================================
CREATE TABLE IF NOT EXISTS players (
    id          INT             AUTO_INCREMENT PRIMARY KEY,
    uuid        VARCHAR(36)     NOT NULL COMMENT 'UUID ของผู้เล่น Java Edition',
    xuid        VARCHAR(20)     DEFAULT NULL COMMENT 'XUID ของผู้เล่น Bedrock Edition',
    platform    ENUM('java', 'bedrock') NOT NULL DEFAULT 'java' COMMENT 'แพลตฟอร์มของผู้เล่น',
    username    VARCHAR(32)     NOT NULL COMMENT 'ชื่อในเกมของผู้เล่น',
    created_at  TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'วันที่สร้างบัญชี',
    last_seen   TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'เข้าเกมล่าสุด',

    -- Index เพื่อค้นหาผู้เล่นได้เร็ว
    UNIQUE INDEX idx_uuid (uuid),
    INDEX idx_xuid (xuid),
    INDEX idx_username (username)
) ENGINE=InnoDB COMMENT='ข้อมูลผู้เล่นทั้งหมดในระบบ';

-- ============================================================
-- ตาราง: ranks
-- เก็บข้อมูลยศของผู้เล่น รองรับชื่อไทย/อังกฤษ
-- ============================================================
CREATE TABLE IF NOT EXISTS ranks (
    id              INT             AUTO_INCREMENT PRIMARY KEY,
    player_id       INT             NOT NULL COMMENT 'FK → players.id',
    rank_name_th    VARCHAR(64)     NOT NULL COMMENT 'ชื่อยศ (ภาษาไทย)',
    rank_name_en    VARCHAR(64)     NOT NULL COMMENT 'ชื่อยศ (ภาษาอังกฤษ)',
    rank_level      INT             NOT NULL DEFAULT 0 COMMENT 'ระดับของยศ (ยิ่งสูงยิ่งมีสิทธิ์มาก)',
    server_type     ENUM('java', 'bedrock', 'both') NOT NULL DEFAULT 'both' COMMENT 'เซิร์ฟเวอร์ที่ใช้ยศนี้',
    created_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    -- Foreign Key เชื่อมกับตาราง players
    CONSTRAINT fk_ranks_player FOREIGN KEY (player_id)
        REFERENCES players(id) ON DELETE CASCADE ON UPDATE CASCADE,

    INDEX idx_player_rank (player_id, rank_level)
) ENGINE=InnoDB COMMENT='ยศของผู้เล่นแต่ละคน (รองรับ TH/EN)';

-- ============================================================
-- ตาราง: tokens
-- เก็บ JWT Token ที่ออกให้แต่ละเซิร์ฟเวอร์/ผู้เล่น
-- ============================================================
CREATE TABLE IF NOT EXISTS tokens (
    id              INT             AUTO_INCREMENT PRIMARY KEY,
    player_id       INT             DEFAULT NULL COMMENT 'FK → players.id (null = server token)',
    token_hash      VARCHAR(255)    NOT NULL COMMENT 'Hash ของ Token (ห้ามเก็บ Token ตรงๆ)',
    token_type      ENUM('server', 'player', 'admin') NOT NULL DEFAULT 'server' COMMENT 'ประเภทของ Token',
    is_active       BOOLEAN         NOT NULL DEFAULT TRUE COMMENT 'Token ยังใช้งานได้หรือไม่',
    created_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at      TIMESTAMP       NULL DEFAULT NULL COMMENT 'วันที่ถูกเพิกถอน (ถ้ามี)',

    CONSTRAINT fk_tokens_player FOREIGN KEY (player_id)
        REFERENCES players(id) ON DELETE SET NULL ON UPDATE CASCADE,

    INDEX idx_token_hash (token_hash),
    INDEX idx_token_active (is_active)
) ENGINE=InnoDB COMMENT='JWT Token ที่ออกให้ (เก็บเฉพาะ hash)';

-- ============================================================
-- ตาราง: sync_logs
-- บันทึก Log การ Sync ข้อมูลระหว่าง Java ↔ Bedrock
-- ============================================================
CREATE TABLE IF NOT EXISTS sync_logs (
    id              INT             AUTO_INCREMENT PRIMARY KEY,
    player_id       INT             NOT NULL COMMENT 'FK → players.id',
    action          VARCHAR(64)     NOT NULL COMMENT 'ประเภทการ Sync เช่น rank_update, data_sync',
    source_server   VARCHAR(32)     NOT NULL COMMENT 'เซิร์ฟเวอร์ต้นทาง',
    target_server   VARCHAR(32)     NOT NULL COMMENT 'เซิร์ฟเวอร์ปลายทาง',
    payload         JSON            DEFAULT NULL COMMENT 'ข้อมูลที่ส่ง (JSON)',
    status          ENUM('pending', 'success', 'failed', 'retrying') NOT NULL DEFAULT 'pending',
    retry_count     INT             NOT NULL DEFAULT 0 COMMENT 'จำนวนครั้งที่ลอง Retry',
    created_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_sync_player FOREIGN KEY (player_id)
        REFERENCES players(id) ON DELETE CASCADE ON UPDATE CASCADE,

    INDEX idx_sync_status (status),
    INDEX idx_sync_player (player_id),
    INDEX idx_sync_created (created_at)
) ENGINE=InnoDB COMMENT='Log การ Sync ข้อมูลข้ามเซิร์ฟเวอร์';

-- ============================================================
-- ตาราง: audit_logs
-- บันทึกการกระทำทั้งหมดเพื่อความปลอดภัย (Audit Trail)
-- ============================================================
CREATE TABLE IF NOT EXISTS audit_logs (
    id              INT             AUTO_INCREMENT PRIMARY KEY,
    player_id       INT             DEFAULT NULL COMMENT 'FK → players.id (null = system action)',
    action          VARCHAR(128)    NOT NULL COMMENT 'การกระทำ เช่น login, rank_change, token_revoke',
    ip_address      VARCHAR(45)     DEFAULT NULL COMMENT 'IP Address ของผู้กระทำ',
    metadata        JSON            DEFAULT NULL COMMENT 'ข้อมูลเพิ่มเติม (JSON)',
    created_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_audit_player FOREIGN KEY (player_id)
        REFERENCES players(id) ON DELETE SET NULL ON UPDATE CASCADE,

    INDEX idx_audit_action (action),
    INDEX idx_audit_created (created_at)
) ENGINE=InnoDB COMMENT='บันทึกกิจกรรมทั้งหมดในระบบ (Security Audit)';

-- ============================================================
-- ตาราง: queue_events
-- คิวสำหรับ Async Write Buffer (ทดแทน Redis เมื่อ Redis ล่ม)
-- ============================================================
CREATE TABLE IF NOT EXISTS queue_events (
    id              INT             AUTO_INCREMENT PRIMARY KEY,
    player_id       INT             DEFAULT NULL COMMENT 'FK → players.id',
    event_type      VARCHAR(64)     NOT NULL COMMENT 'ประเภทของ Event เช่น rank_sync, data_push',
    payload         JSON            NOT NULL COMMENT 'ข้อมูล Event (JSON)',
    status          ENUM('queued', 'processing', 'completed', 'failed') NOT NULL DEFAULT 'queued',
    retry_count     INT             NOT NULL DEFAULT 0,
    created_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processed_at    TIMESTAMP       NULL DEFAULT NULL COMMENT 'เวลาที่ประมวลผลเสร็จ',

    CONSTRAINT fk_queue_player FOREIGN KEY (player_id)
        REFERENCES players(id) ON DELETE SET NULL ON UPDATE CASCADE,

    INDEX idx_queue_status (status),
    INDEX idx_queue_created (created_at)
) ENGINE=InnoDB COMMENT='คิว Event สำหรับ Async Processing';

-- ============================================================
-- ตาราง: backup_log
-- บันทึกประวัติการ Backup ฐานข้อมูล (Snapshot ทุก 24 ชม.)
-- ============================================================
CREATE TABLE IF NOT EXISTS backup_log (
    id              INT             AUTO_INCREMENT PRIMARY KEY,
    backup_file     VARCHAR(255)    NOT NULL COMMENT 'ชื่อไฟล์ Backup',
    status          ENUM('started', 'completed', 'failed') NOT NULL DEFAULT 'started',
    size_bytes      BIGINT          DEFAULT NULL COMMENT 'ขนาดไฟล์ Backup (bytes)',
    started_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at     TIMESTAMP       NULL DEFAULT NULL COMMENT 'เวลาที่ Backup เสร็จ'
) ENGINE=InnoDB COMMENT='ประวัติการ Backup ฐานข้อมูลอัตโนมัติ';

-- ============================================================
-- เพิ่มข้อมูลยศเริ่มต้น (Default Ranks)
-- ============================================================
-- หมายเหตุ: ต้องมี player_id = 0 เป็น system template
-- ใช้เป็นแม่แบบยศที่จะถูก assign ให้ผู้เล่นจริงภายหลัง

-- สร้าง System Player สำหรับเก็บ template
INSERT INTO players (uuid, platform, username) VALUES
    ('00000000-0000-0000-0000-000000000000', 'java', 'SYSTEM')
ON DUPLICATE KEY UPDATE username = 'SYSTEM';

-- เพิ่มยศเริ่มต้น
INSERT INTO ranks (player_id, rank_name_th, rank_name_en, rank_level, server_type) VALUES
    ((SELECT id FROM players WHERE uuid = '00000000-0000-0000-0000-000000000000'), 'ผู้เล่น', 'Player', 0, 'both'),
    ((SELECT id FROM players WHERE uuid = '00000000-0000-0000-0000-000000000000'), 'วีไอพี', 'VIP', 10, 'both'),
    ((SELECT id FROM players WHERE uuid = '00000000-0000-0000-0000-000000000000'), 'ผู้ดูแล', 'Moderator', 50, 'both'),
    ((SELECT id FROM players WHERE uuid = '00000000-0000-0000-0000-000000000000'), 'แอดมิน', 'Admin', 100, 'both');

SELECT '✅ SoulSpace Database — สร้างตารางทั้งหมดเรียบร้อยแล้ว!' AS status;
