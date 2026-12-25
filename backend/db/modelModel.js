
import { createDatabase } from './database.js';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = createDatabase('models.db');

/**
 * 初始化模型管理表
 */
export const init = async () => {
  // 先创建表（如果已存在则忽略）
  await new Promise((resolve) => {
    db.run(`
      CREATE TABLE IF NOT EXISTS models (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL DEFAULT 'detection',
        model_variant TEXT DEFAULT '',
        file_path TEXT NOT NULL DEFAULT '',
        file_size INTEGER DEFAULT 0,
        uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        is_active INTEGER DEFAULT 0,
        description TEXT DEFAULT '',
        is_valid INTEGER DEFAULT 1,
        validation_error TEXT DEFAULT '',
        training_session_id INTEGER DEFAULT NULL,
        class_names TEXT DEFAULT '[]',
        num_classes INTEGER DEFAULT 0,
        stage TEXT DEFAULT 'dev'
      )
    `, [], (err) => { if (err) console.error('创建models表失败:', err); resolve(); });
  });

  // 迁移：确保所有列都存在
  await new Promise((resolve) => {
    db.all(`PRAGMA table_info(models)`, [], (err, rows) => {
      if (err) { resolve(); return; }
      const colNames = rows.map(r => r.name);
      const migrations = [];

      if (!colNames.includes('training_session_id')) {
        migrations.push(new Promise(r => {
          db.run(`ALTER TABLE models ADD COLUMN training_session_id INTEGER DEFAULT NULL`, [], (err2) => {
            if (err2) console.error('迁移training_session_id失败:', err2);
            else console.log('[Model] 已迁移 training_session_id 列到 models 表');
            r();
          });
        }));
      }
      if (!colNames.includes('model_variant')) {
        migrations.push(new Promise(r => {
          db.run(`ALTER TABLE models ADD COLUMN model_variant TEXT DEFAULT ''`, [], (err2) => {
            if (err2) console.error('迁移model_variant失败:', err2);
            else console.log('[Model] 已迁移 model_variant 列到 models 表');
            r();
          });
        }));
      }
      if (!colNames.includes('is_valid')) {
        migrations.push(new Promise(r => {
          db.run(`ALTER TABLE models ADD COLUMN is_valid INTEGER DEFAULT 1`, [], (err2) => {
            if (err2) console.error('迁移is_valid失败:', err2);
            else console.log('[Model] 已迁移 is_valid 列到 models 表');
            r();
          });
        }));
      }
      if (!colNames.includes('validation_error')) {
        migrations.push(new Promise(r => {
          db.run(`ALTER TABLE models ADD COLUMN validation_error TEXT DEFAULT ''`, [], (err2) => {
            if (err2) console.error('迁移validation_error失败:', err2);
            else console.log('[Model] 已迁移 validation_error 列到 models 表');
            r();
          });
        }));
      }
      if (!colNames.includes('class_names')) {
        migrations.push(new Promise(r => {
          db.run(`ALTER TABLE models ADD COLUMN class_names TEXT DEFAULT '[]'`, [], (err2) => {
            if (err2) console.error('迁移class_names失败:', err2);
            else console.log('[Model] 已迁移 class_names 列到 models 表');
            r();
          });
        }));
      }
      if (!colNames.includes('num_classes')) {
        migrations.push(new Promise(r => {
          db.run(`ALTER TABLE models ADD COLUMN num_classes INTEGER DEFAULT 0`, [], (err2) => {
            if (err2) console.error('迁移num_classes失败:', err2);
            else console.log('[Model] 已迁移 num_classes 列到 models 表');
            r();
          });
        }));
      }
      if (!colNames.includes('stage')) {
        migrations.push(new Promise(r => {
          db.run(`ALTER TABLE models ADD COLUMN stage TEXT DEFAULT 'dev'`, [], (err2) => {
            if (err2) console.error('迁移stage失败:', err2);
            else console.log('[Model] 已迁移 stage 列到 models 表');
            r();
          });
        }));
      }

      if (migrations.length === 0) {
        resolve();
      } else {
        Promise.all(migrations).then(() => resolve());
      }
    });
  });

  // 每次启动时扫描磁盘权重文件，补充未入库或路径为空的记录
  scanAndRegisterWeights();
};
/**
 * 扫描 algorithm/weights 目录，将已存在但未入库的文件补充登记
 * 每次启动时执行，空壳记录会被真实文件覆盖
 */
const scanAndRegisterWeights = async () => {
  const weightsRoot = path.resolve(__dirname, '../../algorithm/weights');
  const typeMap = { 'YOLO': 'detection', 'SAM': 'segment' };

  for (const [dir, type] of Object.entries(typeMap)) {
    const dirPath = path.join(weightsRoot, dir);
    if (!fs.existsSync(dirPath)) continue;

    const files = fs.readdirSync(dirPath).filter(f =>
      /\.(pt|pth|onnx|engine|bin)$/i.test(f)
    );

    for (const file of files) {
      const filePath = path.join(dirPath, file).replace(/\\/g, '/');
      const stats = fs.statSync(path.join(dirPath, file));
      const name = file.replace(/\.[^.]+$/, '');

      // 检查是否已存在同名记录
      const existing = await new Promise(resolve => {
        db.get('SELECT id, file_path FROM models WHERE name = ?', [name], (err, row) => resolve(row));
      });

      if (existing) {
        // 同名记录存在，若 file_path 为空但磁盘有文件，则补充
        if (!existing.file_path) {
          db.run(`UPDATE models SET file_path = ?, file_size = ?, description = ?, is_valid = 1 WHERE id = ?`,
            [filePath, stats.size, `自动关联于 ${new Date().toLocaleString()}`, existing.id]);
        }
      } else {
        // 全新文件，插入记录；若有同类型空壳记录则优先更新它
        const placeholder = await new Promise(resolve => {
          db.get('SELECT id FROM models WHERE type = ? AND file_path = "" AND name LIKE ?', [type, '%' + (type === 'detection' ? 'YOLO' : 'SAM') + '%'], (err, row) => resolve(row));
        });
        if (placeholder) {
          db.run(`UPDATE models SET name = ?, file_path = ?, file_size = ?, description = ?, is_valid = 1 WHERE id = ?`,
            [name, filePath, stats.size, `自动关联于 ${new Date().toLocaleString()}`, placeholder.id]);
        } else {
          db.run(`INSERT INTO models (name, type, file_path, file_size, is_active, description, is_valid) VALUES (?, ?, ?, ?, ?, ?, 1)`,
            [name, type, filePath, stats.size, 0, `自动登记于 ${new Date().toLocaleString()}`]);
        }
      }
    }
  }
};

/**
 * 获取所有模型
 */
export const getAllModels = () => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT * FROM models ORDER BY type, id`;
    db.all(sql, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * 获取指定类型的模型列表
 */
export const getModelsByType = (type) => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT * FROM models WHERE type = ? ORDER BY uploaded_at DESC`;
    db.all(sql, [type], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * 获取当前激活的模型
 */
export const getActiveModel = (type) => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT * FROM models WHERE type = ? AND is_active = 1 LIMIT 1`;
    db.get(sql, [type], (err, row) => {
      if (err) reject(err);
      else resolve(row || null);
    });
  });
};

/**
 * 添加新模型
 */
export const addModel = (data) => {
  return new Promise((resolve, reject) => {
    const classNamesArr = Array.isArray(data.class_names)
      ? data.class_names.map(s => String(s).trim()).filter(Boolean)
      : (typeof data.class_names === 'string'
        ? (() => { try { const arr = JSON.parse(data.class_names); return Array.isArray(arr) ? arr : []; } catch { return []; } })()
        : []);
    const numClasses = Number(data.num_classes) || classNamesArr.length || 0;
    const sql = `INSERT INTO models (name, type, model_variant, file_path, file_size, description, training_session_id, class_names, num_classes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    db.run(sql, [
      data.name,
      data.type,
      data.model_variant || '',
      data.file_path || '',
      data.file_size || 0,
      data.description || '',
      data.training_session_id || null,
      JSON.stringify(classNamesArr),
      numClasses
    ], function(err) {
      if (err) reject(err);
      else resolve({ id: this.lastID });
    });
  });
};

/**
 * 更新模型的已解析类别列表与可选变体标识
 */
export const updateModelClasses = (id, classNames = [], modelVariant = null) => {
  return new Promise((resolve, reject) => {
    const clean = Array.isArray(classNames) ? classNames.map(s => String(s).trim()).filter(Boolean) : [];
    const fields = ['class_names = ?', 'num_classes = ?'];
    const params = [JSON.stringify(clean), clean.length];
    if (modelVariant !== null && modelVariant !== undefined && String(modelVariant).trim()) {
      fields.push('model_variant = ?');
      params.push(String(modelVariant).trim().slice(0, 40));
    }
    params.push(id);
    db.run(`UPDATE models SET ${fields.join(', ')} WHERE id = ?`, params, function(err) {
      if (err) reject(err);
      else resolve({ changes: this.changes, class_names: clean, num_classes: clean.length });
    });
  });
};

/**
 * 根据训练会话 ID 获取模型
 */
export const getModelByTrainingSessionId = (sessionId) => {
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM models WHERE training_session_id = ?', [sessionId], (err, row) => {
      if (err) reject(err);
      else resolve(row || null);
    });
  });
};

/**
 * 根据 ID 获取单条模型记录
 */
export const getModelById = (id) => {
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM models WHERE id = ?', [id], (err, row) => {
      if (err) reject(err);
      else resolve(row || null);
    });
  });
};

/**
 * 更新模型名称与备注/描述
 */
export const updateModelMeta = (id, { name, description }) => {
  return new Promise((resolve, reject) => {
    const fields = [];
    const params = [];
    if (name !== undefined && String(name).trim()) {
      fields.push('name = ?');
      params.push(String(name).trim().slice(0, 80));
    }
    if (description !== undefined) {
      fields.push('description = ?');
      params.push(String(description).trim().slice(0, 300));
    }
    if (fields.length === 0) {
      resolve({ id, changes: 0 });
      return;
    }
    params.push(id);
    db.run(`UPDATE models SET ${fields.join(', ')} WHERE id = ?`, params, function (err) {
      if (err) reject(err);
      else resolve({ id, changes: this.changes });
    });
  });
};

const BUILTIN_DETECTION_MODELS = ['yolo26', 'OARS-net', 'XNet'];

/**
 * 校验检测模型名是否合法：允许内置模型名或 models.db 中已注册的检测模型名
 */
export const isValidDetectionModel = async (modelName) => {
  if (typeof modelName !== 'string' || !modelName.trim()) return false;
  if (BUILTIN_DETECTION_MODELS.includes(modelName)) return true;
  try {
    const models = await getModelsByType('detection');
    return models.some(m => m?.name === modelName);
  } catch {
    return false;
  }
};

/**
 * 设置模型的训练会话 ID（建立双向关联）
 */
export const setModelTrainingSession = (modelId, sessionId) => {
  return new Promise((resolve, reject) => {
    db.run('UPDATE models SET training_session_id = ? WHERE id = ?', [sessionId, modelId], function(err) {
      if (err) reject(err);
      else resolve({ changes: this.changes });
    });
  });
};

/**
 * 删除模型（admin 权限）
 */
export const deleteModel = (id) => {
  return new Promise((resolve, reject) => {
    db.run(`DELETE FROM models WHERE id = ?`, [id], function(err) {
      if (err) reject(err);
      else resolve({ deleted: this.changes > 0 });
    });
  });
};

/**
 * 取消激活指定模型
 */
export const deactivateModel = (id) => {
  return new Promise((resolve, reject) => {
    db.run(`UPDATE models SET is_active = 0 WHERE id = ?`, [id], function(err) {
      if (err) reject(err);
      else resolve({ id, changes: this.changes });
    });
  });
};

/**
 * 根据训练会话ID取消激活模型
 */
export const deactivateModelByTrainingSession = (sessionId) => {
  return new Promise((resolve, reject) => {
    db.run(`UPDATE models SET is_active = 0 WHERE training_session_id = ?`, [sessionId], function(err) {
      if (err) reject(err);
      else resolve({ changes: this.changes });
    });
  });
};

/**
 * 切换激活模型（将其他同类型模型设为非激活）
 */
export const setActiveModel = (id, type) => {
  return new Promise((resolve, reject) => {
    // 全局去激活：所有检测模型都取消激活
    db.run(`UPDATE models SET is_active = 0 WHERE type = ?`, [type], (err) => {
      if (err) { reject(err); return; }
      db.run(`UPDATE models SET is_active = 1 WHERE id = ?`, [id], function(err2) {
        if (err2) reject(err2);
        else resolve({ id, is_active: 1 });
      });
    });
  });
};

/**
 * 更新模型信息
 */
export const updateModel = (id, data) => {
  return new Promise((resolve, reject) => {
    const fields = [];
    const values = [];
    if (data.name !== undefined) { fields.push('name = ?'); values.push(data.name); }
    if (data.file_path !== undefined) { fields.push('file_path = ?'); values.push(data.file_path); }
    if (data.description !== undefined) { fields.push('description = ?'); values.push(data.description); }
    if (fields.length === 0) { resolve({}); return; }
    values.push(id);
    db.run(`UPDATE models SET ${fields.join(', ')} WHERE id = ?`, values, function(err) {
      if (err) reject(err);
      else resolve({ id, changes: this.changes });
    });
  });
};

/**
 * 更新模型的验证状态
 */
export const updateModelValidation = (id, isValid, validationError = '') => {
  return new Promise((resolve, reject) => {
    db.run(`UPDATE models SET is_valid = ?, validation_error = ? WHERE id = ?`, [isValid ? 1 : 0, validationError, id], function(err) {
      if (err) reject(err);
      else resolve({ id, is_valid: isValid ? 1 : 0, validation_error: validationError });
    });
  });
};

/**
 * 更新模型发布阶段（dev / staging / prod）
 */
export const updateModelStage = (id, stage) => {
  const safeStage = ['dev', 'staging', 'prod'].includes(stage) ? stage : 'dev';
  return new Promise((resolve, reject) => {
    db.run(`UPDATE models SET stage = ? WHERE id = ?`, [safeStage, id], function(err) {
      if (err) reject(err);
      else resolve({ id: Number(id), stage: safeStage, changes: this.changes });
    });
  });
};
