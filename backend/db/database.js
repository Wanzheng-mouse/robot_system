import sqlite3 from 'sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 统一数据库目录：backend/data/db/（新环境首次启动自动创建）
export const DB_DIR = path.resolve(__dirname, '../data/db');
fs.mkdirSync(DB_DIR, { recursive: true });

// 默认数据库文件位置：backend/data/db/users.db
const defaultDbPath = path.join(DB_DIR, 'users.db');

const db = new (sqlite3.verbose()).Database(defaultDbPath, (err) => {
  if (err) {
    console.error(' [DB] 数据库连接失败:', err.message);
  } else {
    console.log(' [DB] 数据库连接成功');
  }
});

/**
 * 创建独立数据库连接的工厂函数
 * @param {string} filename - 数据库文件名（相对于 backend/data/db 目录，或绝对路径）
 * @returns {sqlite3.Database}
 */
export function createDatabase(filename) {
  const dbPath = filename === ':memory:' ? ':memory:' : path.resolve(DB_DIR, filename);
  const newDb = new (sqlite3.verbose()).Database(dbPath, (err) => {
    if (err) {
      console.error(` [DB] 数据库 ${filename} 连接失败:`, err.message);
    } else {
      console.log(` [DB] 数据库 ${filename} 连接成功`);
    }
  });
  return newDb;
}

// 训练相关表（独立数据库）
const trainingDb = createDatabase('training.db');

export const initTrainingTables = () => new Promise((resolve) => {
  trainingDb.serialize(() => {
    trainingDb.run(`
      CREATE TABLE IF NOT EXISTS training_sessions (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        model_type          TEXT    NOT NULL,
        epochs              INTEGER NOT NULL,
        batch_size          INTEGER NOT NULL,
        image_size          INTEGER NOT NULL DEFAULT 640,
        total_images        INTEGER NOT NULL DEFAULT 0,
        total_annotations   INTEGER NOT NULL DEFAULT 0,
        num_classes         INTEGER NOT NULL DEFAULT 0,
        class_names         TEXT    NOT NULL DEFAULT '[]',
        train_count         INTEGER NOT NULL DEFAULT 0,
        val_count           INTEGER NOT NULL DEFAULT 0,
        test_count          INTEGER NOT NULL DEFAULT 0,
        status              TEXT    NOT NULL DEFAULT 'pending',
        current_epoch       INTEGER NOT NULL DEFAULT 0,
        progress_percent    REAL    NOT NULL DEFAULT 0.0,
        current_loss        REAL,
        val_map             REAL,
        best_weights        TEXT    NOT NULL DEFAULT '',
        dataset_yaml        TEXT    NOT NULL DEFAULT '',
        output_dir          TEXT    NOT NULL DEFAULT '',
        error_msg           TEXT    NOT NULL DEFAULT '',
        note                TEXT    NOT NULL DEFAULT '',
        operator            TEXT    NOT NULL DEFAULT '',
        started_at          DATETIME,
        completed_at        DATETIME,
        created_at          DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    trainingDb.run(`
      CREATE TABLE IF NOT EXISTS trained_models (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        training_session_id INTEGER,
        model_name          TEXT    NOT NULL,
        model_type          TEXT    NOT NULL,
        weights_path        TEXT    NOT NULL,
        registered_model_id INTEGER,
        num_classes         INTEGER NOT NULL DEFAULT 0,
        class_names         TEXT    NOT NULL DEFAULT '[]',
        input_size          INTEGER NOT NULL DEFAULT 640,
        used_count          INTEGER NOT NULL DEFAULT 0,
        last_used_at        DATETIME,
        is_active           INTEGER NOT NULL DEFAULT 0,
        is_deleted          INTEGER NOT NULL DEFAULT 0,
        created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (training_session_id) REFERENCES training_sessions(id)
      )
    `);

    trainingDb.run(`CREATE INDEX IF NOT EXISTS idx_train_status ON training_sessions(status)`);
    trainingDb.run(`CREATE INDEX IF NOT EXISTS idx_train_created ON training_sessions(created_at)`);
    trainingDb.run(`CREATE INDEX IF NOT EXISTS idx_model_active ON trained_models(is_active)`);
    trainingDb.run(`CREATE INDEX IF NOT EXISTS idx_model_type ON trained_models(model_type)`);

    // 为已有数据库补充 registered_model_id 与 note 字段
    trainingDb.run(`ALTER TABLE trained_models ADD COLUMN registered_model_id INTEGER`, () => {});
    trainingDb.run(`ALTER TABLE training_sessions ADD COLUMN note TEXT NOT NULL DEFAULT ''`, () => {});
    trainingDb.run(`ALTER TABLE trained_models ADD COLUMN note TEXT NOT NULL DEFAULT ''`, () => {});

    trainingDb.run('SELECT 1', () => {
      console.log(' [DB] training.db 表初始化完成');
      resolve();
    });
  });
});

export { trainingDb };

export default db;
