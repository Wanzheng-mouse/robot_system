import { createDatabase } from './database.js';
import { getBeijingTimestamp } from './logModel.js';

/**
 * 视觉闭环数据库（A1 标定 / A2 深度抓帧）
 *
 * 表：
 *  - calibration_sessions / calibration_samples：标定会话与样本
 *  - calibrations：求解结果与激活版本
 *  - depth_captures：彩色+深度抓帧元数据
 */
const db = createDatabase(process.env.IPRIS_VISION_DB || 'vision.db');

let initPromise = null;

export function closeVisionDb() {
  return new Promise(resolve => db.close(() => resolve()));
}

export function init() {
  if (initPromise) return initPromise;
  initPromise = new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run(`
        CREATE TABLE IF NOT EXISTS calibration_sessions (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          camera_key   TEXT NOT NULL,
          rig_type     TEXT NOT NULL,
          board_params TEXT NOT NULL,
          intrinsics   TEXT,
          tool_target  TEXT,
          status       TEXT NOT NULL DEFAULT 'collecting',
          operator     TEXT NOT NULL DEFAULT '',
          note         TEXT NOT NULL DEFAULT '',
          created_at   TEXT NOT NULL,
          updated_at   TEXT NOT NULL
        )
      `);
      db.run(`
        CREATE TABLE IF NOT EXISTS calibration_samples (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id INTEGER NOT NULL,
          seq        INTEGER NOT NULL,
          robot_pose TEXT NOT NULL,
          board_pose TEXT NOT NULL,
          corners    TEXT,
          image_path TEXT,
          quality    TEXT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (session_id) REFERENCES calibration_sessions(id) ON DELETE CASCADE
        )
      `);
      db.run(`
        CREATE TABLE IF NOT EXISTS calibrations (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id   INTEGER NOT NULL,
          camera_key   TEXT NOT NULL,
          rig_type     TEXT NOT NULL,
          extrinsics   TEXT NOT NULL,
          intrinsics   TEXT NOT NULL,
          metrics      TEXT NOT NULL,
          sample_count INTEGER NOT NULL,
          version      INTEGER NOT NULL,
          is_active    INTEGER NOT NULL DEFAULT 0,
          operator     TEXT NOT NULL,
          created_at   TEXT NOT NULL
        )
      `);
      db.run(`CREATE INDEX IF NOT EXISTS idx_calib_active ON calibrations(camera_key, is_active)`);
      db.run(`
        CREATE TABLE IF NOT EXISTS depth_captures (
          id           TEXT PRIMARY KEY,
          camera_key   TEXT NOT NULL,
          color_path   TEXT NOT NULL,
          depth_path   TEXT NOT NULL,
          aligned      INTEGER NOT NULL DEFAULT 1,
          intrinsics   TEXT,
          quality      TEXT,
          operator     TEXT NOT NULL DEFAULT '',
          created_at   TEXT NOT NULL,
          expires_at   TEXT,
          parent_capture_id TEXT,
          target_id        TEXT,
          sampled_at       TEXT,
          capture_clock    TEXT,
          robot_pose       TEXT,
          calibration_id   INTEGER
        )
      `);
      // 旧库迁移：字段缺失时补齐，历史抓帧保持空值，不影响读取。
      for (const [column, definition] of [
        ['parent_capture_id', 'TEXT'],
        ['target_id', 'TEXT'],
        ['sampled_at', 'TEXT'],
        ['capture_clock', 'TEXT'],
        ['robot_pose', 'TEXT'],
        ['calibration_id', 'INTEGER']
      ]) {
        db.run(`ALTER TABLE depth_captures ADD COLUMN ${column} ${definition}`, () => {});
      }
      db.run('SELECT 1', (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  });
  return initPromise;
}

const parseJson = (text, fallback = null) => {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
};

const mapSample = (row) => row ? ({
  ...row,
  robot_pose: parseJson(row.robot_pose, {}),
  board_pose: parseJson(row.board_pose, {}),
  corners: parseJson(row.corners, []),
  quality: parseJson(row.quality, {})
}) : null;

const mapSession = (row) => row ? ({
  ...row,
  board_params: parseJson(row.board_params, {}),
  intrinsics: parseJson(row.intrinsics, null),
  tool_target: parseJson(row.tool_target, null)
}) : null;

const mapCalibration = (row) => row ? ({
  ...row,
  extrinsics: parseJson(row.extrinsics, {}),
  intrinsics: parseJson(row.intrinsics, {}),
  metrics: parseJson(row.metrics, {}),
  is_active: Boolean(row.is_active)
}) : null;

export const createSession = (data) => {
  return new Promise((resolve, reject) => {
    const ts = getBeijingTimestamp();
    db.run(
      `INSERT INTO calibration_sessions
       (camera_key, rig_type, board_params, intrinsics, tool_target, status, operator, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'collecting', ?, ?, ?, ?)`,
      [
        data.cameraKey,
        data.rigType || 'eye_to_hand',
        JSON.stringify(data.boardParams || {}),
        data.intrinsics ? JSON.stringify(data.intrinsics) : null,
        data.toolTarget ? JSON.stringify(data.toolTarget) : null,
        data.operator || '',
        data.note || '',
        ts,
        ts
      ],
      function (err) {
        if (err) reject(err);
        else resolve({ id: this.lastID });
      }
    );
  });
};

export const getSession = (id) => {
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM calibration_sessions WHERE id = ?', [id], (err, row) => {
      if (err) return reject(err);
      if (!row) return resolve(null);
      db.all('SELECT * FROM calibration_samples WHERE session_id = ? ORDER BY seq', [id], (err2, samples) => {
        if (err2) reject(err2);
        else resolve({ ...mapSession(row), samples: (samples || []).map(mapSample) });
      });
    });
  });
};

export const listSessions = (limit = 20) => {
  return new Promise((resolve, reject) => {
    db.all(
      'SELECT id, camera_key, rig_type, status, operator, note, created_at, updated_at FROM calibration_sessions ORDER BY id DESC LIMIT ?',
      [Math.max(1, Math.min(100, Number(limit) || 20))],
      (err, rows) => (err ? reject(err) : resolve(rows || []))
    );
  });
};

export const addSample = (sessionId, sample) => {
  return new Promise((resolve, reject) => {
    const ts = getBeijingTimestamp();
    db.run(
      `INSERT INTO calibration_samples
       (session_id, seq, robot_pose, board_pose, corners, image_path, quality, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sessionId,
        sample.seq,
        JSON.stringify(sample.robotPose),
        JSON.stringify(sample.boardPose),
        sample.corners ? JSON.stringify(sample.corners) : null,
        sample.imagePath || null,
        JSON.stringify(sample.quality || {}),
        ts
      ],
      function (err) {
        if (err) reject(err);
        else {
          db.run('UPDATE calibration_sessions SET updated_at = ? WHERE id = ?', [ts, sessionId], () => {});
          resolve({ id: this.lastID });
        }
      }
    );
  });
};

export const deleteSample = (sessionId, sampleId) => {
  return new Promise((resolve, reject) => {
    db.run('DELETE FROM calibration_samples WHERE id = ? AND session_id = ?', [sampleId, sessionId], function (err) {
      if (err) reject(err);
      else resolve({ changes: this.changes });
    });
  });
};

export const updateSession = (id, patch) => {
  return new Promise((resolve, reject) => {
    const fields = [];
    const params = [];
    for (const [key, value] of Object.entries(patch)) {
      fields.push(`${key} = ?`);
      params.push(value);
    }
    params.push(getBeijingTimestamp(), id);
    db.run(`UPDATE calibration_sessions SET ${fields.join(', ')}, updated_at = ? WHERE id = ?`, params, function (err) {
      if (err) reject(err);
      else resolve({ changes: this.changes });
    });
  });
};

export const saveCalibration = (data) => {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT COALESCE(MAX(version), 0) as maxVersion FROM calibrations WHERE camera_key = ?',
      [data.cameraKey],
      (err, row) => {
        if (err) return reject(err);
        const version = (row?.maxVersion || 0) + 1;
        const ts = getBeijingTimestamp();
        db.run(
          `INSERT INTO calibrations
           (session_id, camera_key, rig_type, extrinsics, intrinsics, metrics, sample_count, version, is_active, operator, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
          [
            data.sessionId,
            data.cameraKey,
            data.rigType,
            JSON.stringify(data.extrinsics),
            JSON.stringify(data.intrinsics || {}),
            JSON.stringify(data.metrics || {}),
            data.sampleCount || 0,
            version,
            data.operator || '',
            ts
          ],
          function (err2) {
            if (err2) reject(err2);
            else resolve({ id: this.lastID, version });
          }
        );
      }
    );
  });
};

export const activateCalibration = (id) => {
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM calibrations WHERE id = ?', [id], (err, row) => {
      if (err) return reject(err);
      if (!row) return reject(new Error('标定版本不存在'));
      db.serialize(() => {
        db.run('BEGIN IMMEDIATE');
        db.run('UPDATE calibrations SET is_active = 0 WHERE camera_key = ?', [row.camera_key]);
        db.run('UPDATE calibrations SET is_active = 1 WHERE id = ?', [id], (err2) => {
          if (err2) {
            db.run('ROLLBACK');
            return reject(err2);
          }
          db.run('COMMIT', (err3) => (err3 ? reject(err3) : resolve(mapCalibration({ ...row, is_active: 1 }))));
        });
      });
    });
  });
};

export const getActiveCalibration = (cameraKey) => {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT * FROM calibrations WHERE camera_key = ? AND is_active = 1 ORDER BY id DESC LIMIT 1',
      [cameraKey],
      (err, row) => (err ? reject(err) : resolve(mapCalibration(row)))
    );
  });
};

export const getCalibrationById = (id) => {
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM calibrations WHERE id = ?', [id], (err, row) => {
      if (err) reject(err);
      else resolve(mapCalibration(row));
    });
  });
};

export const getVersions = (cameraKey) => {
  return new Promise((resolve, reject) => {
    const sql = cameraKey
      ? 'SELECT * FROM calibrations WHERE camera_key = ? ORDER BY id DESC'
      : 'SELECT * FROM calibrations ORDER BY id DESC LIMIT 50';
    db.all(sql, cameraKey ? [cameraKey] : [], (err, rows) => {
      if (err) reject(err);
      else resolve((rows || []).map(mapCalibration));
    });
  });
};

export const saveDepthCapture = (data) => {
  return new Promise((resolve, reject) => {
    const ts = getBeijingTimestamp();
    db.run(
      `INSERT OR REPLACE INTO depth_captures
       (id, camera_key, color_path, depth_path, aligned, intrinsics, quality, operator, created_at, expires_at,
        parent_capture_id, target_id, sampled_at, capture_clock, robot_pose, calibration_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.id,
        data.cameraKey,
        data.colorPath,
        data.depthPath,
        data.aligned ? 1 : 0,
        JSON.stringify(data.intrinsics || {}),
        JSON.stringify(data.quality || {}),
        data.operator || '',
        ts,
        data.expiresAt || null,
        data.parentCaptureId || null,
        data.targetId || null,
        data.sampledAt ? new Date(data.sampledAt).toISOString() : null,
        data.captureClock || null,
        data.robotPose ? JSON.stringify(data.robotPose) : null,
        data.calibrationId ?? null
      ],
      function (err) {
        if (err) reject(err);
        else resolve({ id: data.id });
      }
    );
  });
};

// Only observations with depth and a capture-time calibration can be used for planning.
export const recentPlanningCaptures = () => new Promise((resolve, reject) => {
  db.all(`SELECT id, camera_key AS cameraKey, sampled_at AS sampledAt, calibration_id AS calibrationId,
      target_id AS targetId FROM depth_captures
      WHERE expires_at > ? AND calibration_id IS NOT NULL AND sampled_at IS NOT NULL
      ORDER BY sampled_at DESC LIMIT 50`, [new Date().toISOString()],
    (error, rows) => error ? reject(error) : resolve(rows));
});

export const getDepthCapture = (id) => {
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM depth_captures WHERE id = ?', [id], (err, row) => {
      if (err) return reject(err);
      if (!row) return resolve(null);
      resolve({
        ...row,
        aligned: Boolean(row.aligned),
        intrinsics: parseJson(row.intrinsics, {}),
        quality: parseJson(row.quality, {}),
        robotPose: parseJson(row.robot_pose, null)
      });
    });
  });
};
