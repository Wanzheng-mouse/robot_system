import { useEffect, useRef, useState } from 'react';
import { explainInputCatalogError, RUNS_API, runsApi, type AlgorithmInput, type CameraChannel, type InputPicture } from './algorithmRuns';

type Choice = 'live' | 'sample' | 'upload';
type Sample = InputPicture & { sampleId: string; kind: 'sample' };
type Upload = InputPicture & { assetId: string; expiresAt: number; kind: 'upload' };
const prefKey = (username?: string) => `ipris.algorithm-input.${username ?? 'local'}`;
const uploadKey = (username?: string) => `ipris.algorithm-upload.${username ?? 'local'}`;
const EMPTY_SAMPLES: Sample[] = [];

function readStoredUpload(username?: string): Upload | null {
  try {
    const raw = sessionStorage.getItem(uploadKey(username));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Upload>;
    if (
      parsed?.kind === 'upload' &&
      typeof parsed.assetId === 'string' &&
      typeof parsed.name === 'string' &&
      typeof parsed.expiresAt === 'number' &&
      parsed.expiresAt > Date.now()
    ) {
      return parsed as Upload;
    }
    sessionStorage.removeItem(uploadKey(username));
  } catch { /* sessionStorage is optional */ }
  return null;
}

function writeStoredUpload(username: string | undefined, value: Upload | null) {
  try {
    if (value) sessionStorage.setItem(uploadKey(username), JSON.stringify(value));
    else sessionStorage.removeItem(uploadKey(username));
  } catch { /* sessionStorage is optional */ }
}

export function useAlgorithmInput(enabled: boolean, username?: string) {
  const [choice, setChoice] = useState<Choice>(() => {
    try {
      const saved = localStorage.getItem(prefKey(username));
      if (saved === 'live' || saved === 'sample' || saved === 'upload') return saved;
    } catch { /* preference is optional */ }
    return 'sample';
  });
  const [channel, setChannel] = useState<CameraChannel>('global');
  const [catalog, setCatalog] = useState<Sample[] | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [sampleId, setSampleId] = useState('');
  const [upload, setUploadState] = useState<Upload | null>(() => readStoredUpload(username));
  const setUpload = (value: Upload | null) => {
    setUploadState(value);
    writeStoredUpload(username, value);
  };
  const [uploadLoading, setUploadLoading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [badPreview, setBadPreview] = useState<string | null>(null);
  const transfer = useRef<AbortController | null>(null);
  const needsCatalog = enabled && choice !== 'live';

  useEffect(() => {
    if (!needsCatalog) return;
    const controller = new AbortController();
    setCatalog(null);
    setCatalogError('');
    runsApi<{ inputVersion: number; samples: Sample[] }>('/inputs/samples', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    }).then(result => {
      if (result.inputVersion !== 1 || !Array.isArray(result.samples)) throw new Error('输入协议不兼容');
      if (!controller.signal.aborted) setCatalog(result.samples);
    }).catch(async error => {
      if (controller.signal.aborted) return;
      const message = await explainInputCatalogError(error, async () => {
        const health = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2200)]) });
        if (!health.ok) throw new Error('后端健康接口不可用');
        return health.json();
      });
      if (!controller.signal.aborted) setCatalogError(message);
    });
    return () => controller.abort();
  }, [needsCatalog, catalogAttempt]);

  useEffect(() => () => transfer.current?.abort(), []);
  useEffect(() => {
    if (!upload) return;
    const timer = setTimeout(() => {
      setUpload(null);
      setUploadError('上传已过期，请重新选择图片。');
    }, Math.max(0, upload.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [upload]);

  const selectChoice = (value: Choice) => {
    setChoice(value);
    try { localStorage.setItem(prefKey(username), value); } catch { /* preference is optional */ }
  };
  const onUpload = async (file: File) => {
    transfer.current?.abort();
    setUpload(null);
    setUploadLoading(false);
    setUploadError('');
    const mime = file.type || (/\.png$/i.test(file.name) ? 'image/png' : /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : '');
    if (!['image/jpeg', 'image/png'].includes(mime)) { setUploadError('请选择 JPEG 或 PNG 图片。'); return; }
    if (!file.size || file.size > 10 * 1024 * 1024) { setUploadError('图片必须非空且不超过 10 MiB。'); return; }
    const request = new AbortController();
    transfer.current = request;
    setUploadLoading(true);
    try {
      const result = await runsApi<Upload>(`/inputs/upload?${new URLSearchParams({ name: file.name })}`, {
        method: 'POST', headers: { 'Content-Type': mime }, body: file,
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)])
      });
      if (!request.signal.aborted) setUpload(result);
    } catch (error) {
      if (!request.signal.aborted) setUploadError(error instanceof Error ? error.message : '图片上传失败，请重试。');
    } finally {
      if (transfer.current === request && !request.signal.aborted) setUploadLoading(false);
    }
  };

  const samples = catalog ?? EMPTY_SAMPLES;
  const sample = samples.find(item => item.sampleId === sampleId) ?? samples[0];
  const picture = choice === 'sample' ? sample : choice === 'upload' ? upload : null;
  const preview = picture ? `${RUNS_API}/inputs/${picture.kind === 'sample' ? `samples/${encodeURIComponent(picture.sampleId)}` : `uploads/${encodeURIComponent(picture.assetId)}`}` : null;
  const markPreviewFailed = (failedUrl: string | null) => {
    setBadPreview(failedUrl);
    if (choice === 'upload' && upload && failedUrl && failedUrl === preview) {
      setUpload(null);
      setUploadError('上次上传的图片已失效（可能因后端重启或超时），请重新选择文件。');
    }
  };
  const offlineInput: AlgorithmInput | undefined = catalog && picture && preview !== badPreview
    ? picture.kind === 'sample' ? { kind: 'sample', sampleId: picture.sampleId } : { kind: 'upload', assetId: picture.assetId }
    : undefined;
  return { choice, selectChoice, channel, setChannel, samples, sample, setSampleId, picture, preview, offlineInput,
    ready: catalog !== null, catalogError, retryCatalog: () => { setCatalog(null); setBadPreview(null); setCatalogAttempt(value => value + 1); },
    previewFailed: preview !== null && preview === badPreview, markPreviewFailed,
    upload, onUpload, uploadLoading, uploadError, clearUpload: () => { setUpload(null); setUploadError(''); } };
}
