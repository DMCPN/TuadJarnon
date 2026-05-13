// ============================================================
// SoulSpace Central System — Main Application Server
// ระบบศูนย์กลางข้อมูลเซิร์ฟเวอร์ Minecraft (Java & Bedrock)
// ============================================================

// โหลด Environment Variables จากไฟล์ .env ก่อนทุกอย่าง
require('dotenv').config();

const express = require('express');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2/promise');
const rateLimit = require('express-rate-limit');

const app = express();

// ============================================================
// ค่าตั้งต้นจาก Environment Variables
// ============================================================
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const DB_HOST = process.env.DB_HOST || 'localhost';
const DB_PORT = process.env.DB_PORT || 3306;
const DB_USER = process.env.DB_USER || 'root';
const DB_PASS = process.env.DB_PASS || '';
const DB_NAME = process.env.DB_NAME || 'soulspace';

// ตรวจสอบว่ามี JWT_SECRET หรือไม่ (บังคับ)
if (!JWT_SECRET) {
    console.error('❌ [FATAL] JWT_SECRET ไม่ได้ตั้งค่าใน .env — ระบบจะไม่เริ่มทำงาน');
    process.exit(1);
}

// ============================================================
// Layer 3: Data Layer — สร้าง MySQL Connection Pool
// ============================================================
const pool = mysql.createPool({
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    password: DB_PASS,
    database: DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,       // จำกัดจำนวน Connection สูงสุด
    queueLimit: 0,
    charset: 'utf8mb4'
});

// ทดสอบการเชื่อมต่อฐานข้อมูลตอนเริ่มระบบ
async function testDatabaseConnection() {
    try {
        const conn = await pool.getConnection();
        console.log('✅ [DB] เชื่อมต่อ MySQL สำเร็จ');
        conn.release();
    } catch (err) {
        console.error('❌ [DB] เชื่อมต่อ MySQL ล้มเหลว:', err.message);
        console.error('   → ตรวจสอบค่า DB_HOST, DB_USER, DB_PASS ใน .env');
    }
}

// ============================================================
// Layer 1: API Gateway — Rate Limiter
// จำกัดจำนวน Request ต่อ IP เพื่อป้องกัน DDoS/Brute Force
// ============================================================
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,  // หน้าต่างเวลา 15 นาที
    max: 100,                   // สูงสุด 100 requests ต่อ IP ต่อหน้าต่าง
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: 'คำขอมากเกินไป — กรุณารอสักครู่แล้วลองใหม่'
    }
});

// ใช้ Rate Limiter กับทุก API Route
app.use('/api/', apiLimiter);

// Parse JSON Body
app.use(express.json({ limit: '1mb' }));

// ============================================================
// Layer 1: API Gateway — JWT Authentication Middleware
// ตรวจสอบ Token ในทุก Request ที่เข้ามา
// ============================================================
function authenticateToken(req, res, next) {
    // ดึง Token จาก Header: Authorization: Bearer <token>
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({
            success: false,
            error: 'ไม่พบ Token — กรุณาแนบ Authorization Header'
        });
    }

    // ตรวจสอบความถูกต้องของ Token
    jwt.verify(token, JWT_SECRET, (err, decoded) => {
        if (err) {
            // บันทึก Audit Log สำหรับ Token ที่ไม่ถูกต้อง
            console.warn(`⚠️ [AUTH] Token ไม่ถูกต้อง จาก IP: ${req.ip}`);
            return res.status(403).json({
                success: false,
                error: 'Token ไม่ถูกต้องหรือหมดอายุ'
            });
        }
        // เก็บข้อมูลที่ decode ได้ไว้ใน request
        req.user = decoded;
        next();
    });
}

// ============================================================
// Layer 1: Input Validator Middleware
// ตรวจสอบและ Sanitize ข้อมูลที่เข้ามา
// ============================================================
function validateSyncInput(req, res, next) {
    const { uuid, rank_name_th, rank_name_en, rank_level, server_type } = req.body;

    // ตรวจสอบฟิลด์ที่จำเป็น
    if (!uuid || !rank_name_th || !rank_name_en) {
        return res.status(400).json({
            success: false,
            error: 'ข้อมูลไม่ครบ — ต้องมี uuid, rank_name_th, rank_name_en'
        });
    }

    // ตรวจสอบรูปแบบ UUID (Java Edition)
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(uuid)) {
        return res.status(400).json({
            success: false,
            error: 'รูปแบบ UUID ไม่ถูกต้อง'
        });
    }

    // ตรวจสอบ rank_level (ถ้ามี) ต้องเป็นตัวเลข
    if (rank_level !== undefined && (typeof rank_level !== 'number' || rank_level < 0)) {
        return res.status(400).json({
            success: false,
            error: 'rank_level ต้องเป็นตัวเลขที่ไม่ติดลบ'
        });
    }

    // ตรวจสอบ server_type (whitelist)
    const allowedTypes = ['java', 'bedrock', 'both'];
    if (server_type && !allowedTypes.includes(server_type)) {
        return res.status(400).json({
            success: false,
            error: 'server_type ต้องเป็น java, bedrock, หรือ both เท่านั้น'
        });
    }

    next();
}

// ============================================================
// Layer 2: Application — Health Check Endpoint (ไม่ต้องใช้ Token)
// ============================================================
app.get('/api/health', async (req, res) => {
    let dbStatus = 'disconnected';
    try {
        const conn = await pool.getConnection();
        dbStatus = 'connected';
        conn.release();
    } catch (_) {
        dbStatus = 'disconnected';
    }

    res.json({
        success: true,
        service: 'SoulSpace Central System',
        version: '1.0.0',
        uptime: Math.floor(process.uptime()),
        database: dbStatus,
        timestamp: new Date().toISOString()
    });
});

// ============================================================
// Layer 2: Application — POST /api/sync/rank
// รับข้อมูลยศจากเซิร์ฟเวอร์เกม แล้ว Sync ลง Database
// ============================================================
app.post('/api/sync/rank', authenticateToken, validateSyncInput, async (req, res) => {
    const {
        uuid,
        xuid = null,
        platform = 'java',
        username = 'Unknown',
        rank_name_th,
        rank_name_en,
        rank_level = 0,
        server_type = 'both'
    } = req.body;

    // ดึงข้อมูลเซิร์ฟเวอร์ต้นทางจาก Token
    const sourceServer = req.user.server || 'unknown';

    let connection;
    try {
        // ใช้ Transaction เพื่อความปลอดภัยของข้อมูล
        connection = await pool.getConnection();
        await connection.beginTransaction();

        // 1) Upsert ผู้เล่น — สร้างใหม่ถ้ายังไม่มี, อัพเดทถ้ามีแล้ว
        const [playerResult] = await connection.execute(
            `INSERT INTO players (uuid, xuid, platform, username)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                xuid = COALESCE(VALUES(xuid), xuid),
                platform = VALUES(platform),
                username = VALUES(username),
                last_seen = CURRENT_TIMESTAMP`,
            [uuid, xuid, platform, username]
        );

        // ดึง player_id (ไม่ว่าจะ INSERT หรือ UPDATE)
        let playerId;
        if (playerResult.insertId > 0) {
            playerId = playerResult.insertId;
        } else {
            const [rows] = await connection.execute(
                'SELECT id FROM players WHERE uuid = ?', [uuid]
            );
            playerId = rows[0].id;
        }

        // 2) Upsert ยศของผู้เล่น
        await connection.execute(
            `INSERT INTO ranks (player_id, rank_name_th, rank_name_en, rank_level, server_type)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                rank_name_th = VALUES(rank_name_th),
                rank_name_en = VALUES(rank_name_en),
                rank_level = VALUES(rank_level),
                updated_at = CURRENT_TIMESTAMP`,
            [playerId, rank_name_th, rank_name_en, rank_level, server_type]
        );

        // 3) บันทึก Sync Log
        await connection.execute(
            `INSERT INTO sync_logs (player_id, action, source_server, target_server, payload, status)
             VALUES (?, 'rank_update', ?, 'central', ?, 'success')`,
            [playerId, sourceServer, JSON.stringify(req.body)]
        );

        // 4) บันทึก Audit Log
        await connection.execute(
            `INSERT INTO audit_logs (player_id, action, ip_address, metadata)
             VALUES (?, 'rank_sync', ?, ?)`,
            [playerId, req.ip, JSON.stringify({
                source: sourceServer,
                rank: rank_name_en,
                level: rank_level
            })]
        );

        // Commit Transaction
        await connection.commit();

        console.log(`✅ [SYNC] Rank synced: ${username} → ${rank_name_en} (${rank_name_th})`);

        res.json({
            success: true,
            message: 'Sync ยศสำเร็จ',
            data: {
                player_id: playerId,
                uuid,
                rank: rank_name_en,
                rank_th: rank_name_th,
                level: rank_level
            }
        });

    } catch (err) {
        // Rollback ถ้าเกิดข้อผิดพลาด
        if (connection) await connection.rollback();

        console.error('❌ [SYNC] Error:', err.message);

        // บันทึก Audit Log สำหรับ Error
        try {
            await pool.execute(
                `INSERT INTO audit_logs (action, ip_address, metadata)
                 VALUES ('sync_error', ?, ?)`,
                [req.ip, JSON.stringify({ error: err.message, body: req.body })]
            );
        } catch (_) { /* ถ้า log ไม่ได้ก็ไม่เป็นไร */ }

        res.status(500).json({
            success: false,
            error: 'เกิดข้อผิดพลาดในการ Sync ข้อมูล'
        });
    } finally {
        if (connection) connection.release();
    }
});

// ============================================================
// Layer 2: Application — GET /api/player/:uuid
// ดึงข้อมูลผู้เล่นและยศจาก UUID
// ============================================================
app.get('/api/player/:uuid', authenticateToken, async (req, res) => {
    const { uuid } = req.params;

    try {
        const [rows] = await pool.execute(
            `SELECT p.*, r.rank_name_th, r.rank_name_en, r.rank_level, r.server_type
             FROM players p
             LEFT JOIN ranks r ON p.id = r.player_id
             WHERE p.uuid = ?
             ORDER BY r.rank_level DESC`,
            [uuid]
        );

        if (rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'ไม่พบผู้เล่นนี้ในระบบ'
            });
        }

        // จัดรูปแบบข้อมูล
        const player = {
            id: rows[0].id,
            uuid: rows[0].uuid,
            xuid: rows[0].xuid,
            platform: rows[0].platform,
            username: rows[0].username,
            created_at: rows[0].created_at,
            last_seen: rows[0].last_seen,
            ranks: rows.map(r => ({
                name_th: r.rank_name_th,
                name_en: r.rank_name_en,
                level: r.rank_level,
                server_type: r.server_type
            })).filter(r => r.name_en !== null)
        };

        res.json({ success: true, data: player });
    } catch (err) {
        console.error('❌ [PLAYER] Error:', err.message);
        res.status(500).json({
            success: false,
            error: 'เกิดข้อผิดพลาดในการดึงข้อมูลผู้เล่น'
        });
    }
});

// ============================================================
// Layer 2: Utility — สร้าง Token สำหรับทดสอบ (เฉพาะ Development)
// ============================================================
if (process.env.NODE_ENV !== 'production') {
    app.post('/api/dev/generate-token', (req, res) => {
        const { server = 'dev-server', type = 'server' } = req.body || {};
        const token = jwt.sign(
            { server, type, iat: Math.floor(Date.now() / 1000) },
            JWT_SECRET,
            { expiresIn: '24h' }
        );
        console.log(`🔑 [DEV] Token สร้างใหม่สำหรับ: ${server}`);
        res.json({ success: true, token, expiresIn: '24h' });
    });
}

// ============================================================
// Global Error Handler
// ============================================================
app.use((err, req, res, _next) => {
    console.error('❌ [ERROR]', err.stack);
    res.status(500).json({
        success: false,
        error: 'เกิดข้อผิดพลาดภายในระบบ'
    });
});

// ============================================================
// เริ่มเซิร์ฟเวอร์
// ============================================================
app.listen(PORT, async () => {
    console.log('');
    console.log('╔══════════════════════════════════════════╗');
    console.log('║   🌌 SoulSpace Central System v1.0.0    ║');
    console.log('║   ระบบศูนย์กลาง Minecraft Server        ║');
    console.log('╠══════════════════════════════════════════╣');
    console.log(`║   🌐 Port: ${PORT}                          ║`);
    console.log(`║   🔧 Mode: ${(process.env.NODE_ENV || 'development').padEnd(26)}║`);
    console.log('╚══════════════════════════════════════════╝');
    console.log('');

    // ทดสอบเชื่อมต่อ DB
    await testDatabaseConnection();
});
