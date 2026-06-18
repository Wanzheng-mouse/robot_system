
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
    removeModel,
    activateModel,
    deactivateModel
  };
};

export default useModelManagement;
