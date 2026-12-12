import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, FlaskConical, Loader2, Maximize2, Minus, Plus, SkipForward, X, XCircle } from 'lucide-react';
import type { CatalogOperator, CatalogSnapshot, CompileReport } from '../../hooks/operatorFlow';

export interface CanvasNode {
  id: string;
  op: string;
  impl: string;
  params: Record<string, unknown>;
  x: number;
  y: number;
}
export interface CanvasEdge {
  id: string;
  from: { nodeId: string; handle: string };
  to: { nodeId: string; handle: string };
}

const NW = 240;
const PORTS0 = 86;
const STEP = 26;
const FOOTER = 46;
const WORLD_W = 2400;
const WORLD_H = 1700;

const CAT_COLOR: Record<string, { bar: string; iconBg: string }> = {
  perception: { bar: 'linear-gradient(90deg,#0EA5E9,#38BDF8)', iconBg: 'linear-gradient(135deg,#0EA5E9,#38BDF8)' },
  planning: { bar: 'linear-gradient(90deg,#F59E0B,#FBBF24)', iconBg: 'linear-gradient(135deg,#F59E0B,#FBBF24)' }
};

const STAGE_BADGE: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
  running: { label: '运行中', cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30', icon: <Loader2 size={11} className="animate-spin" /> },
  succeeded: { label: '已完成', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30', icon: <CheckCircle2 size={11} /> },
  skipped: { label: '已跳过', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30', icon: <SkipForward size={11} /> },
  failed: { label: '失败', cls: 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30', icon: <XCircle size={11} /> },
  blocked: { label: '阻塞', cls: 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30', icon: <AlertCircle size={11} /> },
  awaiting_selection: { label: '等待选点', cls: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30', icon: <Clock size={11} /> }
};

const nodeHeight = (op: CatalogOperator) => {
  const ports = Math.max(op.ports.in.length, op.ports.out.length, 1);
  return PORTS0 + ports * STEP + FOOTER;
};
const portTop = (index: number) => PORTS0 + index * STEP + STEP / 2 - 6;

export interface NodeTestState {
  enabled: boolean;
  passed: boolean;
  hint: string;
}

interface Props {
  catalog: CatalogSnapshot;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  selected: string | null;
  busy: boolean;
  readOnly?: boolean;
  report?: CompileReport | null;
  stageStatuses?: Record<string, string>;
  testStates?: Record<string, NodeTestState>;
  testingNodeId?: string | null;
  testingElapsedSec?: number;
  onSelect: (id: string | null) => void;
  onMove: (id: string, x: number, y: number) => void;
  onMoveEnd?: () => void;
  onConnect: (from: { nodeId: string; handle: string }, to: { nodeId: string; handle: string }) => void;
  onRemoveNode: (id: string) => void;
  onRemoveEdge: (id: string) => void;
  onDropOperator: (opId: string, x: number, y: number) => void;
  onCycleImpl?: (nodeId: string) => void;
  onTest: (node: CanvasNode) => void;
  onWarn: (message: string) => void;
}

export default function FlowCanvas(props: Props) {
  const {
    catalog, nodes, edges, selected, busy, readOnly = false, report, stageStatuses, testStates,
    testingNodeId = null, testingElapsedSec = 0,
    onSelect, onMove, onMoveEnd, onConnect, onRemoveNode, onRemoveEdge, onDropOperator, onCycleImpl, onTest, onWarn
  } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  const [isPanning, setIsPanning] = useState(false);
  const panCleanupRef = useRef<(() => void) | null>(null);
  const [ghost, setGhost] = useState<{ from: string; handle: string; x: number; y: number } | null>(null);

  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => () => { panCleanupRef.current?.(); }, []);

  // React 的 onWheel 为 passive，无法阻止浏览器缩放；用原生非 passive 监听实现锚点缩放。
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const handler = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const cx = event.clientX - rect.left, cy = event.clientY - rect.top;
      const current = zoomRef.current;
      const wx = (wrap.scrollLeft + cx) / current, wy = (wrap.scrollTop + cy) / current;
      const next = Math.min(2, Math.max(0.3, current * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
      setZoom(next);
      requestAnimationFrame(() => {
        wrap.scrollLeft = wx * next - cx;
        wrap.scrollTop = wy * next - cy;
      });
    };
    wrap.addEventListener('wheel', handler, { passive: false });
    return () => wrap.removeEventListener('wheel', handler);
  }, []);

  // 选中节点按 Delete / Backspace 删除（输入框聚焦时不拦截）。
  useEffect(() => {
    if (!selected || readOnly) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (event.target as HTMLElement | null)?.isContentEditable) return;
      event.preventDefault();
      onRemoveNode(selected);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected, readOnly, onRemoveNode]);

  const opById = useMemo(() => new Map(catalog.operators.map(op => [op.id, op])), [catalog]);
  const nodeById = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes]);

  const nodeErrors = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const item of report?.errors ?? []) {
      if (!item.node) continue;
      const list = map.get(item.node) ?? [];
      list.push(item.message);
      map.set(item.node, list);
    }
    return map;
  }, [report]);

  const edgeErrors = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of report?.errors ?? []) {
      if (item.edge) map.set(item.edge, item.message);
    }
    return map;
  }, [report]);

  const worldPoint = (clientX: number, clientY: number) => {
    const wrap = wrapRef.current;
    if (!wrap) return { x: 0, y: 0 };
    const rect = wrap.getBoundingClientRect();
    return { x: (clientX - rect.left + wrap.scrollLeft) / zoom, y: (clientY - rect.top + wrap.scrollTop) / zoom };
  };

  const portPos = (nodeId: string, handle: string, dir: 'in' | 'out') => {
    const node = nodeById.get(nodeId);
    if (!node) return { x: 0, y: 0 };
    const op = opById.get(node.op);
    const list = dir === 'in' ? op?.ports.in ?? [] : op?.ports.out ?? [];
    const index = Math.max(0, list.findIndex(port => port.handle === handle));
    return { x: node.x + (dir === 'in' ? 0 : NW), y: node.y + portTop(index) + 6 };
  };

  const edgePath = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = Math.max(48, Math.abs(b.x - a.x) * 0.5);
    return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
  };

  const startNodeDrag = (event: React.MouseEvent, node: CanvasNode) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const sx = event.clientX, sy = event.clientY, ox = node.x, oy = node.y;
    let moved = false;
    const move = (ev: MouseEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) <= 4) return;
      moved = true;
      if (readOnly) return;
      onMove(node.id, Math.max(0, Math.min(WORLD_W - NW, ox + dx / zoom)),
        Math.max(0, Math.min(WORLD_H - 140, oy + dy / zoom)));
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('blur', cleanup);
    };
    const up = () => {
      cleanup();
      if (moved) {
        if (!readOnly) onMoveEnd?.();
      } else {
        // 仅纯点击（非拖拽）时打开节点详情侧边栏，拖拽与详情完全解耦。
        onSelect(node.id);
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    window.addEventListener('blur', cleanup);
  };

  const startConnect = (event: React.MouseEvent, node: CanvasNode, handle: string) => {
    if (readOnly) return;
    event.preventDefault();
    event.stopPropagation();
    setGhost({ from: node.id, handle, ...worldPoint(event.clientX, event.clientY) });
    const move = (ev: MouseEvent) => {
      setGhost(current => current ? { ...current, ...worldPoint(ev.clientX, ev.clientY) } : null);
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setGhost(null);
      const element = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const port = element?.closest('[data-ipris-in]') as HTMLElement | null;
      if (!port) return;
      const targetId = port.dataset.node as string;
      const targetHandle = port.dataset.handle as string;
      if (targetId === node.id) {
        onWarn('连线被拒绝：不能连接到节点自身（会形成环路）');
        return;
      }
      const sourceType = (opById.get(node.op)?.ports.out ?? []).find(item => item.handle === handle)?.type;
      const targetNode = nodeById.get(targetId);
      const targetType = targetNode ? (opById.get(targetNode.op)?.ports.in ?? []).find(item => item.handle === targetHandle)?.type : undefined;
      if (!sourceType || sourceType !== targetType) {
        onWarn(`连线被拒绝：${sourceType ?? '未知'} → ${targetType ?? '未知'}，数据句柄类型不匹配`);
        return;
      }
      onConnect({ nodeId: node.id, handle }, { nodeId: targetId, handle: targetHandle });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const fitView = () => {
    const wrap = wrapRef.current;
    if (!wrap || nodes.length === 0) return;
    const pad = 60;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of nodes) {
      const op = opById.get(node.op);
      const h = op ? nodeHeight(op) : 200;
      minX = Math.min(minX, node.x); minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + NW); maxY = Math.max(maxY, node.y + h);
    }
    const next = Math.min(1.5, Math.max(0.3, Math.min((wrap.clientWidth - pad * 2) / (maxX - minX), (wrap.clientHeight - pad * 2) / (maxY - minY))));
    setZoom(next);
    requestAnimationFrame(() => {
      wrap.scrollLeft = (minX + maxX) / 2 * next - wrap.clientWidth / 2;
      wrap.scrollTop = (minY + maxY) / 2 * next - wrap.clientHeight / 2;
    });
  };

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    if (readOnly) return;
    const opId = event.dataTransfer.getData('application/ipris-op');
    if (!opId) return;
    const point = worldPoint(event.clientX, event.clientY);
    onDropOperator(opId, Math.max(0, point.x - NW / 2), Math.max(0, point.y - 24));
  };

  const startCanvasPan = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 1) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    // 避开原生滚动条区域，防止拦截滚动条拖拽。
    if (event.clientX >= rect.left + wrap.clientWidth || event.clientY >= rect.top + wrap.clientHeight) return;

    if (event.button === 1) event.preventDefault();
    panCleanupRef.current?.();

    const startX = event.clientX;
    const startY = event.clientY;
    const startScrollLeft = wrap.scrollLeft;
    const startScrollTop = wrap.scrollTop;
    const isLeftButton = event.button === 0;
    let dragged = false;

    const move = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragged && Math.hypot(dx, dy) <= 3) return;
      if (!dragged) {
        dragged = true;
        setIsPanning(true);
      }
      ev.preventDefault();
      wrap.scrollLeft = startScrollLeft - dx;
      wrap.scrollTop = startScrollTop - dy;
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('blur', cleanup);
      if (panCleanupRef.current === cleanup) panCleanupRef.current = null;
      setIsPanning(false);
    };

    const up = () => {
      cleanup();
      if (!dragged && isLeftButton) onSelect(null);
    };

    panCleanupRef.current = cleanup;
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    window.addEventListener('blur', cleanup);
  };

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
      <div
        ref={wrapRef}
        className={`absolute inset-0 overflow-auto ${isPanning ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
        style={{ backgroundImage: 'radial-gradient(circle, var(--border) 1px, transparent 1.2px)', backgroundSize: '24px 24px' }}
        onDragOver={event => { if (!readOnly) event.preventDefault(); }}
        onDrop={onDrop}
        onMouseDown={startCanvasPan}
      >
        <div style={{ width: WORLD_W * zoom, height: WORLD_H * zoom, position: 'relative' }}>
          <div className="absolute left-0 top-0 origin-top-left" style={{ width: WORLD_W, height: WORLD_H, transform: `scale(${zoom})` }}>
            <svg width={WORLD_W} height={WORLD_H} className="pointer-events-none absolute inset-0 overflow-visible">
              <defs>
                <marker id="flow-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#94A3B8" />
                </marker>
                <marker id="flow-arrow-err" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#EF4444" />
                </marker>
              </defs>
              {edges.map(edge => {
                const a = portPos(edge.from.nodeId, edge.from.handle, 'out');
                const b = portPos(edge.to.nodeId, edge.to.handle, 'in');
                const errMsg = edgeErrors.get(edge.id);
                return (
                  <path
                    key={edge.id}
                    d={edgePath(a, b)}
                    fill="none"
                    stroke={errMsg ? '#EF4444' : '#94A3B8'}
                    strokeWidth={errMsg ? 2.5 : 2}
                    strokeDasharray={errMsg ? '6 4' : undefined}
                    markerEnd={errMsg ? 'url(#flow-arrow-err)' : 'url(#flow-arrow)'}
                    style={{ pointerEvents: 'stroke', cursor: readOnly ? 'default' : 'pointer' }}
                    onClick={event => { event.stopPropagation(); if (!readOnly) onRemoveEdge(edge.id); }}
                  >
                    <title>{errMsg ? `连线错误：${errMsg}` : readOnly ? '只读历史版本' : '点击删除此连线'}</title>
                  </path>
                );
              })}
              {ghost && (
                <path d={edgePath(portPos(ghost.from, ghost.handle, 'out'), { x: ghost.x, y: ghost.y })}
                  fill="none" stroke="#0EA5E9" strokeWidth={2.5} strokeDasharray="7 5" style={{ pointerEvents: 'none' }} />
              )}
            </svg>

            {nodes.map(node => {
              const op = opById.get(node.op);
              if (!op) return null;
              const color = CAT_COLOR[op.category] ?? CAT_COLOR.perception;
              const height = nodeHeight(op);
              const implName = op.impls.find(item => item.id === node.impl)?.name ?? node.impl;
              const testState = testStates?.[node.id] ?? {
                enabled: node.op === 'detect' || node.op === 'grasp_plan',
                passed: false,
                hint: node.op === 'detect' || node.op === 'grasp_plan' ? '点击测试当前算子' : '请先测试通过上游算子'
              };
              const isTestingThis = testingNodeId === node.id;
              const testable = testState.enabled;
              const errs = nodeErrors.get(node.id);
              const hasErr = Boolean(errs && errs.length > 0);
              const stageStatus = isTestingThis ? 'running' : (stageStatuses?.[node.op] ?? (testState.passed ? 'succeeded' : undefined));
              const badge = stageStatus ? STAGE_BADGE[stageStatus] : null;
              const canCycle = !readOnly && op.impls.length > 1 && Boolean(onCycleImpl);

              return (
                <div
                  key={node.id}
                  className={`group absolute w-[240px] ${readOnly ? 'cursor-pointer' : 'cursor-move'} rounded-2xl border bg-[var(--surface-elevated,var(--surface))] shadow-[0_6px_20px_rgba(15,23,42,0.08)] transition-shadow ${
                    isTestingThis
                      ? 'border-sky-500 ring-4 ring-sky-500/25'
                      : hasErr
                        ? 'border-red-500 ring-2 ring-red-500/30'
                        : selected === node.id
                          ? 'border-indigo-500 ring-4 ring-indigo-500/20'
                          : testState.passed
                            ? 'border-emerald-500/50'
                            : 'border-[var(--border)]'
                  }`}
                  style={{ left: node.x, top: node.y, height }}
                  onMouseDown={event => startNodeDrag(event, node)}
                >
                  <div className="absolute left-3.5 right-3.5 top-0 h-[3px] rounded-b" style={{ background: hasErr ? '#EF4444' : color.bar }} />
                  <div className="flex items-center gap-2.5 px-3 pb-2 pt-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-extrabold text-white"
                      style={{ background: color.iconBg }}>{op.label.slice(0, 1)}</span>
                    <span className="min-w-0 flex-1 truncate text-[13.5px] font-bold text-[var(--text)]">{op.label}</span>
                    {hasErr && (
                      <span className="shrink-0 text-red-500" title={errs!.join('；')}>
                        <AlertCircle size={15} />
                      </span>
                    )}
                    {!readOnly && (
                      <button
                        aria-label={`删除节点 ${op.label}`}
                        className="rounded-md p-1 text-[var(--text-muted)] opacity-45 transition-opacity hover:bg-red-500/10 hover:text-red-500 group-hover:opacity-100 focus:opacity-100"
                        onMouseDown={event => event.stopPropagation()}
                        onClick={event => { event.stopPropagation(); onRemoveNode(node.id); }}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-1.5 px-3 pb-2 text-[11px] text-[var(--text-muted)]">
                    <div className="flex min-w-0 items-center gap-1">
                      <span className="shrink-0">算法</span>
                      <button
                        type="button"
                        disabled={!canCycle}
                        title={canCycle ? '点击切换算法实现' : implName}
                        onMouseDown={event => { event.stopPropagation(); }}
                        onClick={event => { event.stopPropagation(); if (canCycle) onCycleImpl?.(node.id); }}
                        className={`inline-flex max-w-[130px] items-center gap-1 truncate rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 ${canCycle ? 'cursor-pointer hover:bg-indigo-500/20' : 'cursor-default'}`}
                      >
                        <i className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                        <span className="truncate">{implName}</span>
                      </button>
                    </div>
                    {badge && (
                      <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                        {badge.icon}{badge.label}
                      </span>
                    )}
                  </div>

                  {op.ports.in.map((port, index) => (
                    <React.Fragment key={`in-${port.handle}`}>
                      <div
                        data-ipris-in
                        data-node={node.id}
                        data-handle={port.handle}
                        title={`输入 ${port.handle} (${port.type})${port.fromRun ? ' · 运行输入' : port.required ? ' · 必需' : ' · 可选'}`}
                        className="absolute -left-[6.5px] h-3 w-3 cursor-crosshair rounded-full border-[2.5px] bg-[var(--surface)] shadow"
                        style={{ top: portTop(index), borderColor: '#0EA5E9' }}
                      />
                      <span
                        className="pointer-events-none absolute left-[14px] max-w-[116px] -translate-y-1/2 truncate text-[10px] font-medium text-[var(--text-muted)]"
                        style={{ top: portTop(index) + 6 }}
                      >
                        {port.handle}{port.fromRun ? ' · 输入' : port.required ? '' : ' · 可选'}
                      </span>
                    </React.Fragment>
                  ))}

                  {op.ports.out.map((port, index) => (
                    <React.Fragment key={`out-${port.handle}`}>
                      <div
                        data-ipris-out
                        data-node={node.id}
                        data-handle={port.handle}
                        title={`输出 ${port.handle} (${port.type})，拖拽到目标节点左侧端口连线`}
                        className="absolute -right-[6.5px] h-3 w-3 cursor-crosshair rounded-full border-[2.5px] bg-[var(--surface)] shadow"
                        style={{ top: portTop(index), borderColor: '#F59E0B' }}
                        onMouseDown={event => startConnect(event, node, port.handle)}
                      />
                      <span
                        className="pointer-events-none absolute right-[14px] max-w-[100px] -translate-y-1/2 truncate text-right text-[10px] font-medium text-[var(--text-muted)]"
                        style={{ top: portTop(index) + 6 }}
                      >
                        {port.handle}
                      </span>
                    </React.Fragment>
                  ))}

                  <div className="absolute inset-x-0 bottom-0 border-t border-[var(--border)] px-3 py-2">
                    <button
                      type="button"
                      className={`w-full rounded-lg border px-2 py-1.5 text-[11.5px] font-semibold transition-colors ${
                        isTestingThis
                          ? 'cursor-wait border-sky-500/50 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : testState.passed
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-55 dark:text-emerald-300'
                            : testable
                              ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-700 hover:bg-indigo-500/20 disabled:opacity-55 dark:text-indigo-300'
                              : 'cursor-not-allowed border-[var(--border)] bg-[var(--surface)]/50 text-[var(--text-muted)] opacity-55'
                      }`}
                      disabled={!testable || busy}
                      title={isTestingThis ? '正在运行单算子推理计算，请稍候…' : testState.hint}
                      onMouseDown={event => event.stopPropagation()}
                      onClick={event => { event.stopPropagation(); if (testable) onTest(node); }}
                    >
                      {isTestingThis ? (
                        <><Loader2 size={12} className="mr-1 inline animate-spin" />测试中… {testingElapsedSec}s</>
                      ) : (
                        <><FlaskConical size={11} className="mr-1 inline" />{testState.passed ? '重新测试' : testable ? '测试' : '需先测上游'}</>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="absolute bottom-4 left-4 z-10 flex items-center gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated,var(--surface))] p-1 shadow-lg">
        <button
          type="button"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-sm font-bold text-[var(--text-secondary)] hover:bg-indigo-500/10 hover:text-indigo-600 dark:hover:text-indigo-300"
          aria-label="缩小"
          onClick={() => setZoom(value => Math.max(0.3, value / 1.25))}
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-sm font-bold text-[var(--text-secondary)] hover:bg-indigo-500/10 hover:text-indigo-600 dark:hover:text-indigo-300"
          aria-label="放大"
          onClick={() => setZoom(value => Math.min(2, value * 1.25))}
        >
          <Plus size={14} />
        </button>
        <span className="w-12 text-center font-mono text-[11px] font-bold text-[var(--text-muted)]">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11.5px] font-semibold text-[var(--text-secondary)] hover:bg-indigo-500/10 hover:text-indigo-600 dark:hover:text-indigo-300"
          onClick={fitView}
        >
          <Maximize2 size={12} /> 适应
        </button>
      </div>
    </div>
  );
}
