import React, { useEffect, useRef, useState } from 'react';
import { Archive, ArrowRight, Check, Copy, ListTree, Package, Pencil, Plus, RefreshCw } from 'lucide-react';
import { RoleType, TabKey } from '../../types';
import { Entry, Kind, Part, Recipe, message, reference, request, statuses, time } from './catalog';
import VersionEditor from './VersionEditor';
import { AutomaticPlan } from './AutomaticPlan';
import { RecipeTask } from './RecipeTask';
import { useProductionLinks } from './links';
import { scenes } from './catalog';
import './production.css';

import { ImageGallery } from './ImageGallery';

interface Props {
  kind: Kind;
  role: RoleType;
  maintenance: boolean;
  navigate: (tab: TabKey) => void;
  editing: React.MutableRefObject<boolean>;
}
function PublishAction({ item, publish, complete }: { item: Entry; publish: () => void; complete: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const alert = useRef<HTMLDivElement>(null);
  const missing: string[] = [];
  if (item.kind === 'workpieces') {
    ['长', '宽', '高'].forEach((name, i) => {
      if (item.spec.dimensions[i] == null) missing.push(name);
    });
    if (item.spec.graspToleranceMm == null) missing.push('抓取容差');
  }
  useEffect(() => {
    if (!attempt) return;
    alert.current?.focus({ preventScroll: true });
    alert.current?.scrollIntoView({ block: 'nearest' });
  }, [attempt]);
  return <>
    <button className="ds-btn ds-btn-primary ds-btn-sm" onClick={() => {
      if (missing.length) setAttempt(n => n + 1);
      else publish();
    }}><Check size={15}/>发布</button>
    {attempt > 0 && missing.length > 0 && <div ref={alert} role="alert" tabIndex={-1}
      className="order-last w-full wp-alert">
      <span><strong>未能发布</strong>　请填写{missing.join('、')}</span>
      <button type="button" className="ds-btn ds-btn-primary ds-btn-sm" onClick={complete}>立即完善</button>
    </div>}
  </>;
}

function Details({ item, parts, recipes, writable }: { item: Entry; parts: Part[]; recipes: Recipe[]; writable: boolean }) {
  const { go } = useProductionLinks();
  if (item.kind === 'workpieces') {
    const spec = item.spec;
    const used = recipes.filter(r => r.status === 'published' && r.spec.rules.some(rule =>
      parts.some(p => p.id === rule.partId && p.code === item.code)));
    return <>
      <div className="wp-overview">
        {!!spec.images?.length && <ImageGallery images={spec.images} />}
        <dl className="wp-specs">
          {[['识别标签', spec.label], ['分类', spec.category], ['材质',spec.material || '—'],
            ['长 × 宽 × 高', spec.dimensions.length ? spec.dimensions.join(' × ') + ' mm' : '待填写'],
            ['抓取容差', spec.graspToleranceMm == null ? '待填写' : spec.graspToleranceMm + ' mm']].map(([k,v]) =>
            <div key={k}><dt>{k}</dt><dd className={v === '待填写' ? 'wp-missing' : ''}>{v}</dd></div>)}
        </dl>
      </div>
      {!!item.models?.length && <details className="wp-fold">
        <summary>关联模型 · {item.models.length}</summary>
        {item.models.map(m=><p className="break-all" key={m.modelId+'-'+m.classId}>
          {m.modelName}{m.active?'（已激活）':''} · #{m.classId} {m.label}
        </p>)}
      </details>}
      {spec.grasp && <p>抓取要求 · {spec.grasp}</p>}
      {used.length > 0 && <details className="wp-fold"><summary>关联配方 · {used.length}</summary>
        {used.map(r => {
          const p = parts.find(part => part.code === item.code && r.spec.rules.some(rule => rule.partId === part.id));
          return <button key={r.id} className="block text-left text-[var(--primary)] py-1"
            onClick={() => go({ tab: 'recipes', id: r.id, partId: p?.id })}>{reference(r)} →</button>;
        })}</details>}
    </>;
  }
  return <>
    <p>{item.spec.source} · {item.spec.sceneType === 'simple' ? '简单场景' : '复杂场景'} · {item.spec.mode} · {scenes[item.spec.scene]} · 单次超时 {item.spec.timeoutSec} 秒</p>
    {item.spec.visualFlow && <p>视觉算子流 · {item.spec.visualFlow.name} v{item.spec.visualFlow.version} · {item.spec.visualFlow.model}
      {writable && <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => go({tab:'flow',flowId:item.spec.visualFlow?.id})}>查看算子流 →</button>}</p>}
    <div className="space-y-2"><h3 className="font-bold">分拣规则 · {item.spec.rules.length}</h3>
      {item.spec.rules.map(r => {
        const p = parts.find(part => part.id === r.partId);
        return <div key={r.partId} className="production-section space-y-1">
          <div className="flex gap-2 items-center flex-wrap font-semibold">
            {p ? <button className="text-[var(--primary)] text-left" onClick={() => go({ tab: 'workpieces', id: p.id })}>{reference(p)}</button> : '无法读取工件'} <ArrowRight size={16} className="text-[var(--primary)]"/> {r.destination}
          </div>
          <p className="production-muted">标签 {p?.spec.label} · 放置点 [{r.position.join(', ')}] mm · 放置容差 {r.placeToleranceMm} mm</p>
          <div className="flex items-center flex-wrap gap-2">
            <span className="production-muted">仿真夹爪最大开度 {r.gripperMaxWidthMm ?? 80} mm · 最低抓取评分 {r.minScore ?? '沿用算法节点'}</span>
            {p && writable && item.status === 'published' &&
              <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => go({tab:'monitor', binding:{ recipe:item, part:p }})}>在算法监控验证 →</button>}
          </div>
          {p?.status !== 'published' && <p className="text-[var(--warning)]">
            {item.status === 'published' ? '配方沿用发布时的工件信息。' : '工件已变更，发布前请重新选择。'}</p>}
        </div>;
      })}
    </div>
  </>;
}

export default function ProductionCatalog({ kind, role, navigate, editing, maintenance }: Props) {
  const { target, go } = useProductionLinks();
  const initial = target?.tab === kind ? target : undefined;
  const link = initial?.tab === 'recipes' ? initial : undefined;
  const isPart = kind === 'workpieces';
  const name = isPart ? '工件' : '配方';
  const Icon = isPart ? Package : ListTree;
  const [grantId,setGrantId] = useState<number>();
  const writable = role !== 'operator';
  const [rows, setRows] = useState<Entry[]>([]);
  const [selected, setSelected] = useState<number | undefined>(initial?.id);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState<{ original?: Entry; base?: Entry; seed?: number }>();
  const root = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const parts = rows.filter((r): r is Part => r.kind === 'workpieces');
  const recipes = rows.filter((r): r is Recipe => r.kind === 'recipes');
  const entries = isPart ? parts : recipes;
  const canAdd = isPart || parts.some(p => p.status === 'published');
  const groups = new Map<string, Entry[]>();
  for (const row of entries) {
    if (!groups.has(row.code)) groups.set(row.code, []);
    groups.get(row.code)!.push(row);
  }
  const query = search.trim().toLowerCase();
  const visible = Array.from(groups.values(), group => {
    const available = group.filter(r => r.status === 'draft' || r.status === 'published');
    if (isPart) group = [available[0] ?? group[0]];
    const match = filter ? group.filter(r => r.status === filter) : available.length ? available : [group[0]];
    return match.find(r => [r.code, r.name, r.kind === 'workpieces' ? r.spec.label + ' ' + r.spec.category : r.spec.source]
      .join(' ').toLowerCase().includes(query));
  }).filter((r): r is Entry => !!r);
  const chosen = entries.find(r => r.id === selected);
  const current = isPart ? visible.find(r=>r.code===chosen?.code) ?? visible[0]
    : chosen && visible.some(r => r.code === chosen.code) ? chosen : visible[0];
  const history = entries.filter(r => r.code === current?.code);
  const published = history.find(r => r.status === 'published');
  const active = entries.filter(r => r.status === 'published').length;
  function focusTop() {
    requestAnimationFrame(() => {
      root.current?.focus({ preventScroll: true });
      root.current?.scrollIntoView({ block: 'start' });
    });
  }
  async function refresh(seed?: number) {
    setBusy(true); setError(''); setNotice('');
    try {
      const data = await request<Entry[]>('');
      setRows(data);
      if (seed && writable) {
        const part = data.find(p => p.id === seed && p.kind === 'workpieces' && p.status === 'published');
        if (part) { setEditor({ seed }); setNotice('已带入 ' + reference(part)); }
        else setError('工件已更新或归档，请重新选择已发布工件。');
      }
      if (initial?.id && !data.some(row => row.kind === kind && row.id === initial.id)) setError('引用的记录不存在，请核对来源。');
    }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void refresh(link?.seed); }, []);
  useEffect(() => {
    editing.current = !!editor;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    if (editor) window.addEventListener('beforeunload', guard);
    return () => { editing.current = false; window.removeEventListener('beforeunload', guard); };
  }, [editing, editor]);
  function edit(original?: Entry, base?: Entry) {
    returnTo.current = document.activeElement as HTMLElement;
    setError(''); setNotice(''); setEditor({ original, base });
    root.current?.scrollIntoView({ block: 'start' });
  }
  function cancel() {
    if (!window.confirm('放弃本次编辑并返回列表？')) return;
    setEditor(undefined); setError('');
    const label = returnTo.current?.textContent === '立即完善' ? '发布' : returnTo.current?.textContent;
    requestAnimationFrame(() => {
      const button = Array.from(root.current?.querySelectorAll('button') ?? []).find(b => b.textContent === label);
      (button ?? root.current)?.focus();
    });
  }
  async function mutate(path: string, action: string, data: object = {}) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request<Entry>(path, data);
      setEditor(undefined); setSearch(''); setFilter(''); setSelected(result.id);
      setNotice(reference(result) + ' 已' + action);
      try { setRows(await request<Entry[]>('')); }
      catch { setRows([]); setError('操作已成功，列表加载失败，请刷新。'); }
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); focusTop(); }
  }
  function transition(row: Entry, publish: boolean) {
    const hint = publish
      ? '发布 ' + reference(row) + '？' + (isPart ? '发布后可用于模型训练。' : published ? '将替代已发布的 v' + published.version + '，历史任务保持原快照。' : '发布只校验配置，不会启动任务。')
      : '归档 ' + reference(row) + '？归档后将停止接受新引用，历史数据保留。';
    if (window.confirm(hint)) void mutate('/versions/' + row.id + (publish ? '/publish' : '/archive'), publish ? '发布' : '归档', {allowOperator:publish && role==='admin' && grantId===row.id});
  }
  return <div className={'ds-page production-page shrink-0 space-y-4' + (isPart ? ' wp-page' : '')} tabIndex={-1} ref={root}>
    <header className="ds-page-header">
      <div><h2 className="ds-page-title flex items-center gap-2"><Icon size={23}/>
        {editor ? (editor.base ? '编辑' : editor.original ? '复制' : '新建') + name : isPart ? '工件库' : '工艺配方'}</h2>
        {!isPart && <p className="ds-page-subtitle">{editor ? (editor.original ? '基于 ' + reference(editor.original) : '除选填项外，请填写全部字段')
          : '共 ' + groups.size + ' 个' + name + ' · 已发布 ' + active + ' · 草稿 ' + entries.filter(r => r.status === 'draft').length + (writable ? '' : ' · 只读')}</p>}
      </div>
      {!editor && <div className="ds-page-actions">
        <button className="ds-btn ds-btn-secondary ds-btn-sm" disabled={busy} onClick={() => refresh()}><RefreshCw size={15}/>刷新</button>
        {writable && canAdd && <button className="ds-btn ds-btn-primary ds-btn-sm" disabled={busy} onClick={() => edit()}><Plus size={16}/>新建{name}</button>}
      </div>}
    </header>
    {notice && <p role="status" className="text-[var(--success)]">{notice}</p>}
    {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
    {editor ? <VersionEditor kind={kind} {...editor} parts={parts} busy={busy} cancel={cancel}
      save={data => mutate('/' + kind + '/drafts', '保存为草稿', data)}/> :
      !entries.length ? <div className="ds-card p-10 text-center space-y-3">
        <Icon size={40} className="mx-auto text-[var(--primary)]"/>
        <h3 className="font-bold">{busy ? '正在加载…' : error ? '暂时无法加载' : '暂无' + name}</h3>
        {!busy && !error && <p className="production-muted">{isPart ? '登记工件规格和抓取要求，发布后即可加入配方。' :
          '先发布工件，再按工件设置分拣去向和放置坐标。'}</p>}
        {!busy && !canAdd && <button onClick={() => navigate('workpieces')} className="ds-btn ds-btn-secondary">前往工件库</button>}
      </div> :
      <div className="production-layout">
        <section className="ds-card p-3 min-w-0 space-y-2">
          <input type="search" aria-label="搜索" className="ds-input" placeholder={isPart ? '搜索工件' : '编码、名称或取料区'}
            value={search} onChange={e => { setSearch(e.target.value); setSelected(undefined); }}/>
          <select aria-label="状态筛选" className="ds-select" value={filter} onChange={e => { setFilter(e.target.value); setSelected(undefined); }}>
            <option value="">全部状态</option>
            {['published','draft','archived'].map(s => <option key={s} value={s}>{statuses[s as Entry['status']]}</option>)}
          </select>
          <div className="production-list">
            {visible.map(v => <button key={v.code} aria-pressed={v.code === current?.code} onClick={() => { setSelected(v.id); setNotice(''); setError(''); }}>
              {v.kind === 'workpieces' && v.spec.images?.[0] && <img alt="" loading="lazy" className="float-left w-10 h-10 object-contain rounded-lg mr-2 bg-white" src={'/api/production/images/' + v.spec.images[0]} />}
              <span className="flex items-start justify-between gap-2"><strong>{v.name}</strong>
                <span className={'production-badge ' + v.status}>{statuses[v.status]}</span></span>
              <span className="production-muted">{v.code}{v.kind === 'recipes' && ' · v' + v.version + ' · ' + v.spec.rules.length + ' 条规则'}</span>
            </button>)}
            {!visible.length && <p className="p-3 production-muted">没有匹配项</p>}
          </div>
        </section>
        {current && <section key={current.id} className="ds-card min-w-0 p-5 space-y-4">
          <div className="flex flex-wrap justify-between gap-3">
            <div><p className="production-muted">{current.code}{!isPart && ' · v' + current.version}</p>
              <h3 className="text-lg font-bold">{current.name} <span className={'production-badge ' + current.status}>{statuses[current.status]}</span></h3></div>
            {!isPart && <select aria-label="版本记录" className="ds-select !w-auto max-w-full self-start" value={current.id}
              onChange={e => { setSelected(Number(e.target.value)); setNotice(''); setError(''); }}>
              {history.map(v => <option key={v.id} value={v.id}>v{v.version} · {statuses[v.status]}</option>)}
            </select>}
          </div>
          {!isPart && published && published.id !== current.id && <button className="text-[var(--primary)] font-semibold" onClick={() => setSelected(published.id)}>当前生效 v{published.version} · 查看 →</button>}
          {writable && <fieldset disabled={busy} className="flex flex-wrap gap-2 min-w-0">
            {current.kind==='recipes' && current.status==='draft' && role==='admin' &&
              <label className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={grantId===current.id}
                onChange={e=>setGrantId(e.target.checked ? current.id : undefined)}/>允许操作员创建仿真任务</label>}
            {current.status === 'draft' && <PublishAction item={current} publish={() => transition(current, true)}
              complete={() => {
                edit(current, history[0]);
                requestAnimationFrame(() => {
                  const first = root.current?.querySelector<HTMLInputElement>('form input:invalid');
                  first?.focus({ preventScroll: true });
                  first?.scrollIntoView({ block: 'center' });
                });
              }} />}
            {canAdd && <>
              <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => edit(current, history[0])}><Pencil size={14}/>{current.status === 'draft' ? '编辑草稿' : isPart ? '编辑工件' : '另存新版本'}</button>
              <button title="复制" aria-label="复制" className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => edit(current)}><Copy size={14}/>{!isPart && '复制'}</button>
            </>}
            {['draft','published'].includes(current.status) && <button title="归档" aria-label="归档" className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => transition(current, false)}><Archive size={14}/>{!isPart && '归档'}</button>}
          </fieldset>}
          {current.kind==='recipes' && current.status==='published' && writable && <AutomaticPlan recipe={current} canReview={role==='admin' && !maintenance}/>}
          <Details item={current} parts={parts} recipes={recipes} writable={writable}/>
          <details className="wp-fold" open={!isPart || undefined}>
            <summary>{isPart ? '工件档案' : '配方档案 · v' + current.version}</summary>
            {current.kind === 'workpieces' && current.spec.trainingSource && <p>训练类别 {current.spec.trainingSource.classId} · 模型 #{current.spec.trainingSource.modelIds.join('、#')} · 训练记录 #{current.spec.trainingSource.sessionIds.join('、#')}</p>}
          {current.notes && <p className="whitespace-pre-wrap">备注 · {current.notes}</p>}
          <div className="production-muted">
            <p>{time(current.createdAt)} · {current.author} 创建</p>
            {current.publishedAt && <p>{time(current.publishedAt)} · {current.publishedBy} 发布</p>}
            {current.archivedAt && <p>{time(current.archivedAt)} · {current.archivedBy} 归档</p>}
          </div>
          </details>
          {current.kind === 'recipes' && current.status === 'published' && (role === 'admin' || (role==='operator' && current.spec.allowOperator)) &&
            (maintenance ? <p className="production-muted">维护模式下暂停创建仿真任务。</p> :
              <RecipeTask delegated={role==='operator'} recipe={current} parts={parts} initialPart={link?.id === current.id ? link.partId : undefined}
                initialRun={link?.id === current.id ? link.runId : undefined}/>)}
          {current.kind === 'workpieces' && current.status === 'published' &&
            <div className="flex gap-2 flex-wrap">
              {writable && <button className="ds-btn ds-btn-primary ds-btn-sm" onClick={() => go({ tab:'recipes', seed:current.id })}>用此工件新建配方</button>}
              <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => navigate('recipes')}>前往工艺配方 <ArrowRight size={14}/></button>
            </div>}
        </section>}
      </div>}
  </div>;
}
