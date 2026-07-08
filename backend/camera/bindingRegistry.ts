/**
 * deviceId ↔ opencvIndex 绑定注册表（阶段 3 引入）
 *
 * 设计：
 *   - 启动时从 SQLite 全量加载到内存（双向 Map）
 *   - 写操作（upsert/remove）同步落 SQLite + 更新两个 Map
 *   - 提供 O(1) 查询接口（lookupByDeviceId / lookupByOpencvIndex）
 *   - deviceRegistry.list() 合并时按 opencvIndex 查询
 *
 * 与 deviceRegistry 的关系：
 *   - deviceRegistry 管"系统当前可用的相机"（Python 枚举，TTL 15s）
 *   - bindingRegistry 管"deviceId↔opencvIndex 显式绑定"（持久化，重启仍在）
 *   - 两者合并：deviceRegistry 拿 enumerate + bindingRegistry 拿 deviceId + boundByUser
 */

import {
  initCameraBindingsTable,
  getAllBindings,
  upsertBinding as dbUpsertBinding,
  removeBinding as dbRemoveBinding,
  BindingEntry,
} from '../db/cameraBindings';

export type { BindingEntry };

class BindingRegistry {
  private byDeviceId: Map<string, BindingEntry> = new Map();
  private byOpencvIndex: Map<number, BindingEntry> = new Map();
  private initialized = false;

  /** 启动时初始化（建表 + 全量加载） */
  public async init(): Promise<void> {
    if (this.initialized) return;
    try {
      await initCameraBindingsTable();
      const all = await getAllBindings();
      for (const entry of all) {
        this.byDeviceId.set(entry.deviceId, entry);
        this.byOpencvIndex.set(entry.opencvIndex, entry);
      }
      console.log(`[bindingRegistry] 初始化完成，加载 ${all.length} 条 binding`);
      this.initialized = true;
    } catch (err: any) {
      console.error('[bindingRegistry] 初始化失败:', err.message);
      // 不抛异常：binding 加载失败不应阻塞服务启动
      this.initialized = true;
    }
  }

  /** 按 deviceId 查询（O(1)） */
  public lookupByDeviceId(deviceId: string): BindingEntry | null {
    return this.byDeviceId.get(deviceId) ?? null;
  }

  /** 按 opencvIndex 查询（O(1)） */
  public lookupByOpencvIndex(opencvIndex: number): BindingEntry | null {
    return this.byOpencvIndex.get(opencvIndex) ?? null;
  }

  /** 列出全部 binding */
  public list(): BindingEntry[] {
    return Array.from(this.byDeviceId.values());
  }

  /** upsert：写 SQLite + 更新两个 Map */
  public async upsert(
    entry: Omit<BindingEntry, 'createdAt' | 'updatedAt'>
  ): Promise<BindingEntry> {
    const saved = await dbUpsertBinding(entry);
    this.byDeviceId.set(saved.deviceId, saved);
    this.byOpencvIndex.set(saved.opencvIndex, saved);
    return saved;
  }

  /** 物理删除：写 SQLite + 更新两个 Map */
  public async remove(deviceId: string): Promise<{ removed: boolean }> {
    const existing = this.byDeviceId.get(deviceId);
    const result = await dbRemoveBinding(deviceId);
    if (result.removed && existing) {
      this.byDeviceId.delete(deviceId);
      this.byOpencvIndex.delete(existing.opencvIndex);
    }
    return result;
  }
}

/** 单例 */
export const bindingRegistry = new BindingRegistry();
