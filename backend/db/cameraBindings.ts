/**
 * camera_bindings 表 CRUD（阶段 3 引入）
 *
 * 表结构：
 *   device_id        TEXT PRIMARY KEY         浏览器 deviceId
 *   opencv_index     INTEGER NOT NULL         Python OpenCV 相机索引
 *   camera_type      TEXT NOT NULL            CameraSourceType
 *   serial           TEXT                     realsense 才用
 *   bound_by_user    INTEGER NOT NULL         0 = 自动启发式（未启用，目前用 1）；1 = 手动绑定
 *   created_at       INTEGER NOT NULL         ms timestamp
 *   updated_at       INTEGER NOT NULL         ms timestamp
 *
 * 复用 backend/db/database.js 的 sqlite3 + createDatabase 模式
 * 独立数据库文件 camera_bindings.db
 */

import type { Database } from 'sqlite3';
import { createDatabase } from './database.js';

let dbInstance: Database | null = null;

function getDb(): Database {
  if (!dbInstance) {
    dbInstance = createDatabase('camera_bindings.db');
  }
  return dbInstance;
}

export interface BindingEntry {
  deviceId: string;
  opencvIndex: number;
  cameraType: string;       // 'opencv-webcam' | 'realsense' | ...
  serial: string | null;
  boundByUser: boolean;
  createdAt: number;
  updatedAt: number;
}

/** 建表（idempotent） */
export const initCameraBindingsTable = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const db = getDb();
    db.serialize(() => {
      db.run(
        `CREATE TABLE IF NOT EXISTS camera_bindings (
          device_id        TEXT PRIMARY KEY,
          opencv_index     INTEGER NOT NULL,
          camera_type      TEXT NOT NULL DEFAULT 'opencv-webcam',
          serial           TEXT,
          bound_by_user    INTEGER NOT NULL DEFAULT 1,
          created_at       INTEGER NOT NULL,
          updated_at       INTEGER NOT NULL
        )`,
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
      db.run(`CREATE INDEX IF NOT EXISTS idx_bindings_opencv ON camera_bindings(opencv_index)`);
    });
  });

/** 全部 binding（用于调试 + 前端 fallback） */
export const getAllBindings = (): Promise<BindingEntry[]> =>
  new Promise((resolve, reject) => {
    const db = getDb();
    db.all(
      `SELECT device_id as deviceId,
              opencv_index as opencvIndex,
              camera_type as cameraType,
              serial,
              bound_by_user as boundByUserRaw,
              created_at as createdAt,
              updated_at as updatedAt
         FROM camera_bindings
        ORDER BY updated_at DESC`,
      [],
      (err, rows: any[]) => {
        if (err) {
          reject(err);
          return;
        }
        const out: BindingEntry[] = (rows || []).map((r) => ({
          deviceId: r.deviceId,
          opencvIndex: r.opencvIndex,
          cameraType: r.cameraType,
          serial: r.serial ?? null,
          boundByUser: r.boundByUserRaw === 1,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        }));
        resolve(out);
      }
    );
  });

/** 按 deviceId 查（用于前端 CameraSource 合并） */
export const lookupBindingByDeviceId = (deviceId: string): Promise<BindingEntry | null> =>
  new Promise((resolve, reject) => {
    const db = getDb();
    db.get(
      `SELECT device_id as deviceId,
              opencv_index as opencvIndex,
              camera_type as cameraType,
              serial,
              bound_by_user as boundByUserRaw,
              created_at as createdAt,
              updated_at as updatedAt
         FROM camera_bindings
        WHERE device_id = ?`,
      [deviceId],
      (err, row: any) => {
        if (err) {
          reject(err);
          return;
        }
        if (!row) {
          resolve(null);
          return;
        }
        resolve({
          deviceId: row.deviceId,
          opencvIndex: row.opencvIndex,
          cameraType: row.cameraType,
          serial: row.serial ?? null,
          boundByUser: row.boundByUserRaw === 1,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        });
      }
    );
  });

/** 按 opencvIndex 查（用于 deviceRegistry.list() 合并） */
export const lookupBindingByOpencvIndex = (opencvIndex: number): Promise<BindingEntry | null> =>
  new Promise((resolve, reject) => {
    const db = getDb();
    db.get(
      `SELECT device_id as deviceId,
              opencv_index as opencvIndex,
              camera_type as cameraType,
              serial,
              bound_by_user as boundByUserRaw,
              created_at as createdAt,
              updated_at as updatedAt
         FROM camera_bindings
        WHERE opencv_index = ?`,
      [opencvIndex],
      (err, row: any) => {
        if (err) {
          reject(err);
          return;
        }
        if (!row) {
          resolve(null);
          return;
        }
        resolve({
          deviceId: row.deviceId,
          opencvIndex: row.opencvIndex,
          cameraType: row.cameraType,
          serial: row.serial ?? null,
          boundByUser: row.boundByUserRaw === 1,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        });
      }
    );
  });

/** upsert 一条 binding */
export const upsertBinding = (entry: Omit<BindingEntry, 'createdAt' | 'updatedAt'>): Promise<BindingEntry> =>
  new Promise((resolve, reject) => {
    const db = getDb();
    const now = Date.now();
    db.run(
      `INSERT INTO camera_bindings
         (device_id, opencv_index, camera_type, serial, bound_by_user, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         opencv_index = excluded.opencv_index,
         camera_type  = excluded.camera_type,
         serial       = excluded.serial,
         bound_by_user = excluded.bound_by_user,
         updated_at   = excluded.updated_at`,
      [
        entry.deviceId,
        entry.opencvIndex,
        entry.cameraType,
        entry.serial ?? null,
        entry.boundByUser ? 1 : 0,
        now,
        now,
      ],
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({
          ...entry,
          createdAt: now,
          updatedAt: now,
        });
      }
    );
  });

/** 物理删除一条 binding（按 deviceId） */
export const removeBinding = (deviceId: string): Promise<{ removed: boolean }> =>
  new Promise((resolve, reject) => {
    const db = getDb();
    db.run(
      `DELETE FROM camera_bindings WHERE device_id = ?`,
      [deviceId],
      function (err) {
        if (err) {
          reject(err);
          return;
        }
        resolve({ removed: (this.changes ?? 0) > 0 });
      }
    );
  });
