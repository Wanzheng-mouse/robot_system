import { createDatabase, trainingDb, initTrainingTables } from './database.js';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 复用统一连接的 training 数据库
const db = trainingDb;

export const init = () => initTrainingTables();

/**
 * 后端启动时：将所有"训练中"状态的会话标记为"已中断"
 * 解决后端重启导致进程状态丢失的问题
 */
export const resetStaleSessions = () => {
  return new Promise((resolve, reject) => {
    const sql = `
      UPDATE training_sessions
      SET status = 'stopped', completed_at = datetime('now')
      WHERE status IN ('running', 'preparing')
    `;
    db.run(sql, [], function (err) {
      if (err) { reject(err); return; }
      if (this.changes > 0) {
        console.log(`[训练] 后端启动时重置了 ${this.changes} 个过时训练会话`);
      }
      resolve({ changes: this.changes });
    });
  });
};

// ------------------- training_sessions -------------------

/**
 * 创建一条新的训练会话记录
 */
export const createSession = (data) => {
  return new Promise((resolve, reject) => {
    const sql = `
      INSERT INTO training_sessions (
        model_type, epochs, batch_size, image_size,
        total_images, total_annotations, num_classes, class_names,
        train_count, val_count, test_count,
        status, current_epoch, progress_percent,
        operator, output_dir, started_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'preparing', 0, 0.0, ?, ?, datetime('now'))
    `;
    db.run(sql, [
      data.model_type || 'XNet',
      data.epochs || 50,
      data.batch_size || 8,
      data.image_size || 640,
      data.total_images || 0,
      data.total_annotations || 0,
      data.num_classes || 0,
      JSON.stringify(data.class_names || []),
      data.train_count || 0,
      data.val_count || 0,
      data.test_count || 0,
      data.operator || '',
      data.output_dir || ''
    ], function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID });
    });
  });
};

/**
 * 更新训练会话进度
 */
export const updateSessionProgress = (id, data) => {
  return new Promise((resolve, reject) => {
    const fields = [];
    const values = [];

    if (data.status !== undefined) {
      fields.push('status = ?');
      values.push(data.status);
      if (data.status === 'running' || data.status === 'preparing') {
        fields.push("started_at = COALESCE(started_at, datetime('now'))");
      }
      if (data.status === 'completed' || data.status === 'failed') {
        fields.push("completed_at = datetime('now')");
      }
    }
    if (data.current_epoch !== undefined) {
      fields.push('current_epoch = ?');
      values.push(data.current_epoch);
    }
    if (data.progress_percent !== undefined) {
      fields.push('progress_percent = ?');
      values.push(data.progress_percent);
    }
    if (data.current_loss !== undefined) {
      fields.push('current_loss = ?');
      values.push(data.current_loss);
    }
    if (data.val_map !== undefined) {
      fields.push('val_map = ?');
      values.push(data.val_map);
    }
    if (data.error_msg !== undefined) {
      fields.push('error_msg = ?');
      values.push(data.error_msg);
    }

    if (fields.length === 0) { resolve({}); return; }
    values.push(id);

    db.run(`UPDATE training_sessions SET ${fields.join(', ')} WHERE id = ?`, values, function (err) {
      if (err) reject(err);
      else resolve({ id, changes: this.changes });
    });
  });
};

/**
 * 训练结束时写入最终结果
 */
export const finishSession = (id, data) => {
  return new Promise((resolve, reject) => {
    const sql = `
      UPDATE training_sessions SET
        status           = ?,
        current_epoch    = COALESCE(?, current_epoch),
        progress_percent = COALESCE(?, progress_percent),
        current_loss     = ?,
        val_map          = ?,
        best_weights     = ?,
        dataset_yaml     = ?,
        num_classes      = COALESCE(?, num_classes),
        class_names      = COALESCE(?, class_names),
        completed_at     = datetime('now'),
        error_msg        = COALESCE(?, error_msg)
      WHERE id = ?
    `;
    db.run(sql, [
      data.status || 'completed',
      data.current_epoch,
      data.progress_percent,
      data.current_loss ?? null,
      data.val_map ?? null,
      data.best_weights || '',
      data.dataset_yaml || '',
      data.num_classes ?? null,
      data.class_names ? JSON.stringify(data.class_names) : null,
      data.error_msg || '',
      id
    ], function (err) {
      if (err) reject(err);
      else resolve({ id, changes: this.changes });
    });
  });
};

/**
 * 分页查询训练会话历史
 */
export const getSessions = ({ page = 1, pageSize = 10, status = '' } = {}) => {
  return new Promise((resolve, reject) => {
    const offset = (page - 1) * pageSize;
    const conditions = [];
    const params = [];

    if (status) {
      conditions.push('status = ?');
      params.push(status);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countSql = `SELECT COUNT(*) as total FROM training_sessions ${where}`;
    db.get(countSql, params, (err, row) => {
      if (err) { reject(err); return; }
      const total = row?.total || 0;

      const dataSql = `
        SELECT * FROM training_sessions ${where}
        ORDER BY created_at DESC
        LIMIT ? OFFSET ?
      `;
      db.all(dataSql, [...params, pageSize, offset], (err2, rows) => {
        if (err2) reject(err2);
        else {
          // 解析 class_names JSON
          const parsed = (rows || []).map(r => ({
            ...r,
            class_names: (() => { try { return JSON.parse(r.class_names || '[]'); } catch { return []; } })()
          }));
          resolve({ rows: parsed, total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
        }
      });
    });
  });
};

/**
 * 获取训练会话统计
 */
export const getSessionStats = () => {
  return new Promise((resolve, reject) => {
    const sql = `
      SELECT
        COUNT(*)                       as total,
        SUM(CASE WHEN status = 'preparing' THEN 1 ELSE 0 END) as preparing,
        SUM(CASE WHEN status = 'running'   THEN 1 ELSE 0 END) as running,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN status = 'failed'    THEN 1 ELSE 0 END) as failed,
        SUM(CASE WHEN status = 'stopped'   THEN 1 ELSE 0 END) as stopped
      FROM training_sessions
    `;
    db.get(sql, [], (err, row) => {
      if (err) reject(err);
      else resolve(row || { total: 0, preparing: 0, running: 0, completed: 0, failed: 0, stopped: 0 });
    });
  });
};

/**
 * 根据 ID 获取单条训练会话
 */
export const getSessionById = (id) => {
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM training_sessions WHERE id = ?', [id], (err, row) => {
      if (err) { reject(err); return; }
      if (!row) { resolve(null); return; }
      try { row.class_names = JSON.parse(row.class_names || '[]'); } catch {}
      resolve(row);
    });
  });
};

/**
 * 根据 ID 获取单条训练产出模型
 */
export const getTrainedModelById = (id) => {
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM trained_models WHERE id = ?', [id], (err, row) => {
      if (err) { reject(err); return; }
      if (!row) { resolve(null); return; }
      try { row.class_names = JSON.parse(row.class_names || '[]'); } catch {}
      resolve(row);
    });
  });
};

// ------------------- trained_models -------------------

/**
 * 创建训练产出的模型记录
 */
export const createTrainedModel = (data) => {
  return new Promise((resolve, reject) => {
    const sql = `
      INSERT INTO trained_models (
        training_session_id, model_name, model_type, weights_path,
        num_classes, class_names, input_size
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `;
    db.run(sql, [
      data.training_session_id || null,
      data.model_name || '',
      data.model_type || 'XNet',
      data.weights_path || '',
      data.num_classes || 0,
      JSON.stringify(data.class_names || []),
      data.input_size || 640
    ], function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID });
    });
  });
};

/**
 * 设置某个训练产出模型为激活状态（同时取消其他同类型激活状态）
 */
export const activateModel = (id) => {
  return new Promise((resolve, reject) => {
    // 全局去激活：所有已激活模型都取消激活
    db.run(`UPDATE trained_models SET is_active = 0 WHERE is_active = 1`, [], (err) => {
      if (err) { reject(err); return; }
      db.run(`UPDATE trained_models SET is_active = 1 WHERE id = ? AND is_deleted = 0`, [id], function (err2) {
        if (err2) reject(err2);
        else resolve({ id, changes: this.changes });
      });
    });
  });
};

/**
 * 取消激活模型
 */
export const deactivateModel = (id) => {
  return new Promise((resolve, reject) => {
    db.run(`UPDATE trained_models SET is_active = 0 WHERE id = ?`, [id], function(err) {
      if (err) reject(err);
      else resolve({ id, changes: this.changes });
    });
  });
};

/**
 * 设置训练模型的关联模型ID
 */
export const setRegisteredModelId = (trainedModelId, registeredModelId) => {
  return new Promise((resolve, reject) => {
    db.run(`UPDATE trained_models SET registered_model_id = ? WHERE id = ?`, [registeredModelId, trainedModelId], function(err) {
      if (err) reject(err);
      else resolve({ changes: this.changes });
    });
  });
};

/**
 * 软删除模型
 */
export const softDeleteModel = (id) => {
  return new Promise((resolve, reject) => {
    db.run(`UPDATE trained_models SET is_deleted = 1, is_active = 0 WHERE id = ?`, [id], function (err) {
      if (err) reject(err);
      else resolve({ id, changes: this.changes });
    });
  });
};

/**
 * 获取当前激活模型（按类型）
 */
export const getActiveModel = (modelType) => {
  return new Promise((resolve, reject) => {
    db.get(
      `SELECT * FROM trained_models WHERE model_type = ? AND is_deleted = 0 AND is_active = 1 LIMIT 1`,
      [modelType],
      (err, row) => {
        if (err) { reject(err); return; }
        if (!row) { resolve(null); return; }
        try { row.class_names = JSON.parse(row.class_names || '[]'); } catch {}
        resolve(row);
      }
    );
  });
};

/**
 * 获取所有可用模型（未删除）
 */
export const getAllModels = ({ modelType = '' } = {}) => {
  return new Promise((resolve, reject) => {
    const conditions = ['is_deleted = 0'];
    const params = [];
    if (modelType) {
      conditions.push('model_type = ?');
      params.push(modelType);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    db.all(`SELECT * FROM trained_models ${where} ORDER BY created_at DESC`, params, (err, rows) => {
      if (err) reject(err);
      else {
        const parsed = (rows || []).map(r => ({
          ...r,
          class_names: (() => { try { return JSON.parse(r.class_names || '[]'); } catch { return []; } })()
        }));
        resolve(parsed);
      }
    });
  });
};

/**
 * 增加模型使用计数
 */
export const incrementModelUsage = (id) => {
  return new Promise((resolve, reject) => {
    db.run(
      `UPDATE trained_models SET used_count = used_count + 1, last_used_at = datetime('now') WHERE id = ?`,
      [id],
      function (err) {
        if (err) reject(err);
        else resolve({ id, changes: this.changes });
      }
    );
  });
};
