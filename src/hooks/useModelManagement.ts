
import { useState, useEffect, useCallback } from 'react';

export interface Model {
  id: number;
  name: string;
  type: 'detection' | 'segment';
  file_path: string;
  file_size: number;
  uploaded_at: string;
  is_active: number;
  description: string;
  model_variant?: string;
  box_format?: 'OBB' | 'HBB' | 'MASK';
  file_exists?: boolean;
  is_valid?: number;
  validation_error?: string;
  training_session_id?: number | null;
  class_names?: string[];
  num_classes?: number;
  val_map?: number | null;
  note?: string;
  stage?: 'dev' | 'staging' | 'prod';
}

async function parseJsonSafe(res: Response, fallback: string) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(res.status === 404 ? '后端尚未加载最新模型管理接口，请重启服务后重试' : `${fallback}（HTTP ${res.status}）`);
  }
}

export interface ModelStats {
  total: number;
  activeCount: number;
}

const useModelManagement = () => {
  const [detectionModels, setDetectionModels] = useState<Model[]>([]);
  const [segmentModels, setSegmentModels] = useState<Model[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 获取所有检测模型
  const fetchDetectionModels = useCallback(async () => {
    try {
      const res = await fetch('/api/models?type=detection');
      if (res.ok) {
        const json = await res.json();
        setDetectionModels(json.data || []);
      }
    } catch (err) {
      console.error('获取检测模型失败:', err);
    }
  }, []);

  // 获取所有分割模型
  const fetchSegmentModels = useCallback(async () => {
    try {
      const res = await fetch('/api/models?type=segment');
      if (res.ok) {
        const json = await res.json();
        setSegmentModels(json.data || []);
      }
    } catch (err) {
      console.error('获取分割模型失败:', err);
    }
  }, []);

  // 获取所有模型
  const fetchAllModels = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/models');
      if (res.ok) {
        const json = await res.json();
        const all = json.data || [];
        setDetectionModels(all.filter((m: Model) => m.type === 'detection'));
        setSegmentModels(all.filter((m: Model) => m.type === 'segment'));
      }
    } catch (err) {
      setError('获取模型列表失败');
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  // 添加模型
  const addModel = useCallback(async (data: { name: string; type: 'detection' | 'segment'; file_path?: string; file_size?: number; description?: string; operator?: string }) => {
    const res = await fetch('/api/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const json = await res.json();
    if (!json.success) {
      throw new Error(json.error || '添加模型失败');
    }
    return json;
  }, []);

  // 上传模型权重文件
  const uploadModel = useCallback(async (file: File, type: 'detection' | 'segment', name?: string, operator?: string) => {
    const formData = new FormData();
    formData.append('weight', file);
    formData.append('type', type);
    if (name) formData.append('name', name);
    if (operator) formData.append('operator', operator);

    const res = await fetch('/api/models/upload', {
      method: 'POST',
      body: formData
    });
    const json = await res.json();
    if (!json.success) {
      throw new Error(json.error || '上传模型失败');
    }
    // 等待服务器端处理完毕后再刷新列表
    await new Promise(r => setTimeout(r, 200));
    await fetchAllModels();
    return json;
  }, [fetchAllModels]);

  // 删除模型（admin）
  const removeModel = useCallback(async (id: number, operator?: string, role?: string) => {
    const res = await fetch(`/api/models/${id}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'x-user-role': role || ''
      },
      body: JSON.stringify({ operator })
    });
    const json = await res.json();
    if (!json.success) {
      throw new Error(json.error || '删除模型失败');
    }
    return json;
  }, []);

  // 激活模型
  const activateModel = useCallback(async (id: number, type: 'detection' | 'segment', operator?: string, role?: string) => {
    const res = await fetch(`/api/models/${id}/activate`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-user-role': role || ''
      },
      body: JSON.stringify({ type, operator })
    });
    const json = await res.json();
    if (!json.success) {
      throw new Error(json.error || '激活模型失败');
    }
    return json;
  }, []);

  // 取消激活模型
  const deactivateModel = useCallback(async (id: number, type: 'detection' | 'segment', operator?: string, role?: string) => {
    const res = await fetch(`/api/models/${id}/deactivate`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-user-role': role || ''
      },
      body: JSON.stringify({ type, operator })
    });
    const json = await res.json();
    if (!json.success) {
      throw new Error(json.error || '取消激活模型失败');
    }
    return json;
  }, []);

  // 获取指定类型的当前激活模型
  const fetchActiveModel = useCallback(async (type: 'detection' | 'segment'): Promise<Model | null> => {
    try {
      const res = await fetch(`/api/models/active?type=${type}`);
      if (res.ok) {
        const json = await res.json();
        return json.data || null;
      }
    } catch (err) {
      console.error('获取激活模型失败:', err);
    }
    return null;
  }, []);

  // 按本地路径注册大模型（绕过 500MB HTTP 上传限制）
  const registerLocalModel = useCallback(async (payload: {
    filePath: string;
    type: 'detection' | 'segment';
    name?: string;
    description?: string;
    modelVariant?: string;
    skipValidation?: boolean;
    operator?: string;
  }) => {
    const res = await fetch('/api/models/register-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = await parseJsonSafe(res, '本地路径注册失败');
    if (!res.ok || !json.success) {
      throw new Error(json.error || '本地路径注册失败');
    }
    await fetchAllModels();
    return json;
  }, [fetchAllModels]);

  // 编辑模型名称与备注（关联训练记录时后端双向同步）
  const updateModelMeta = useCallback(async (id: number, payload: { name?: string; description?: string; note?: string }) => {
    const res = await fetch(`/api/models/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = await parseJsonSafe(res, '更新模型信息失败');
    if (!res.ok || !json.success) {
      throw new Error(json.error || '更新模型信息失败');
    }
    await fetchAllModels();
    return json;
  }, [fetchAllModels]);

  // 重新校验模型权重文件
  const revalidateModel = useCallback(async (id: number) => {
    const res = await fetch(`/api/models/${id}/validate`, {
      method: 'POST'
    });
    const json = await parseJsonSafe(res, '校验模型失败');
    if (!res.ok || !json.success) {
      throw new Error(json.error || '校验模型失败');
    }
    await fetchAllModels();
    return json;
  }, [fetchAllModels]);

  // 轻量读取权重文件内部的可检测类别列表并落库
  const inspectModelClasses = useCallback(async (id: number) => {
    const res = await fetch(`/api/models/${id}/inspect-classes`, {
      method: 'POST'
    });
    const json = await parseJsonSafe(res, '读取权重类别失败');
    if (!res.ok || !json.success) {
      throw new Error(json.error || '读取权重类别失败');
    }
    await fetchAllModels();
    return json;
  }, [fetchAllModels]);

  // 初始化加载
  useEffect(() => {
    fetchAllModels();
  }, [fetchAllModels]);

  return {
    detectionModels,
    segmentModels,
    loading,
    error,
    fetchAllModels,
    fetchDetectionModels,
    fetchSegmentModels,
    fetchActiveModel,
    addModel,
    uploadModel,
    registerLocalModel,
    updateModelMeta,
    revalidateModel,
    inspectModelClasses,
    removeModel,
    activateModel,
    deactivateModel
  };
};

export default useModelManagement;
