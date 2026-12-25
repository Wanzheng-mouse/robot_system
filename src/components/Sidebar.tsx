import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Video,
  Box,
  Sliders,
  ListChecks,
  Package,
  ListTree,
  FileText,
  Hexagon,
  ChevronDown,
  Layers,
  Cpu,
  Target,
  Monitor,
  Crosshair,
  Bell,
  ClipboardList,
  Eye,
  Settings,
  HeartPulse,
  History,
  Workflow,
  BarChart3
} from 'lucide-react';
import { TabKey, RoleType, ConfigSubKey, MonitorSubKey } from '../types';

interface SidebarProps {
  appVersion: string;
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  activeConfigSub: ConfigSubKey;
  onConfigSubChange: (sub: ConfigSubKey) => void;
  activeMonitorSub: MonitorSubKey;
  onMonitorSubChange: (sub: MonitorSubKey) => void;
  userRole: RoleType;
  onShowNotice: () => void;
  hasUnreadNotice?: boolean;
}

interface NavItem {
  key: TabKey;
  label: string;
  icon: React.ElementType;
  roles: RoleType[];
  configSub?: ConfigSubKey;
  monitorSub?: MonitorSubKey;
  hint?: string;
}

interface NavGroup {
  key: string;
  label: string;
  icon: React.ElementType;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    key: 'production',
    label: '生产',
    icon: ClipboardList,
    items: [
      { key: 'dashboard', label: '生产看板', icon: BarChart3, roles: ['admin', 'operator', 'engineer'], hint: 'OEE、单件追溯、批量排程与料框库存' },
      { key: 'task', label: '任务管理', icon: ListChecks, roles: ['admin', 'operator', 'engineer'], hint: '任务队列与执行详情' },
      { key: 'workpieces', label: '工件库', icon: Package, roles: ['admin', 'operator', 'engineer'], hint: '工件规格与识别标签' },
      { key: 'recipes', label: '工艺配方', icon: ListTree, roles: ['admin', 'operator', 'engineer'], hint: '分拣规则与配方版本' }
    ]
  },
  {
    key: 'device',
    label: '设备',
    icon: Box,
    items: [
      { key: 'monitor', label: '视频监控', icon: Video, roles: ['admin', 'operator', 'engineer'], monitorSub: 'video', hint: '相机画面与实时结果' },
      { key: 'monitor', label: '算法监控', icon: Cpu, roles: ['admin', 'operator', 'engineer'], monitorSub: 'algorithm', hint: '算法链路与运行结果' },
      { key: 'trace', label: '溯源记录', icon: History, roles: ['admin', 'operator', 'engineer'], hint: '按次查询算法执行及结果' },
      { key: 'teach', label: '示教控制', icon: Box, roles: ['admin', 'engineer'], hint: 'Jog、路点与轨迹' },
      { key: 'config', label: '标定中心', icon: Crosshair, roles: ['admin', 'engineer'], configSub: 'calibration', hint: '手眼标定与坐标验证' }
    ]
  },
  {
    key: 'vision',
    label: '视觉',
    icon: Eye,
    items: [
      { key: 'flow', label: '算子流编排', icon: Workflow, roles: ['admin', 'engineer'], hint: '算子拖拽式编排、参数调整与单算子测试' },
      { key: 'config', label: '模型管理', icon: Layers, roles: ['admin', 'engineer'], configSub: 'model' },
      { key: 'config', label: '模型训练', icon: Cpu, roles: ['admin', 'engineer'], configSub: 'algorithm' },
      { key: 'config', label: '模板库', icon: Target, roles: ['admin', 'engineer'], configSub: 'template' }
    ]
  },
  {
    key: 'system',
    label: '系统',
    icon: Settings,
    items: [
      { key: 'config', label: '参数配置', icon: Sliders, roles: ['admin', 'engineer'], configSub: 'param' },
      { key: 'log', label: '诊断日志', icon: FileText, roles: ['admin', 'engineer'] },
      { key: 'maintenance', label: '系统维护', icon: HeartPulse, roles: ['admin', 'engineer'], hint: '一键体检与状态报告' }
    ]
  }
];

const Sidebar: React.FC<SidebarProps> = ({
  appVersion,
  activeTab,
  onTabChange,
  activeConfigSub,
  onConfigSubChange,
  activeMonitorSub,
  onMonitorSubChange,
  userRole,
  onShowNotice,
  hasUnreadNotice = false
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const isItemActive = (item: NavItem) => {
    if (item.key !== activeTab) return false;
    if (item.key === 'config') return activeConfigSub === item.configSub;
    if (item.key === 'monitor') return activeMonitorSub === item.monitorSub;
    return true;
  };

  const handleItemClick = (item: NavItem) => {
    if (item.key === 'config' && item.configSub) {
      onConfigSubChange(item.configSub);
    }
    if (item.key === 'monitor' && item.monitorSub) {
      onMonitorSubChange(item.monitorSub);
    }
    onTabChange(item.key);
  };

  return (
    <aside className="ds-sidebar w-[236px] flex flex-col shrink-0 m-3 mr-2 h-[calc(100vh-1.5rem)] overflow-hidden">
      {/* 标志 */}
      <div className="px-5 py-6 border-b" style={{ borderColor: 'var(--sidebar-border)' }}>
        <div className="flex items-center gap-3">
          <div
            className="w-12 h-12 rounded-xl flex items-center justify-center"
            style={{
              background: 'linear-gradient(135deg, var(--sidebar-active) 0%, var(--sidebar-active-light) 100%)',
              boxShadow: '0 0 20px var(--sidebar-glow)'
            }}
          >
            <Hexagon className="text-white" size={24} />
          </div>
          <div>
            <h1
              className="text-white text-[28px] font-black tracking-tight leading-none italic"
              style={{ fontFamily: 'var(--font-heading)' }}
            >
              IPRIS
            </h1>
            <p
              className="text-[11px] font-semibold uppercase tracking-widest mt-0.5"
              style={{ color: 'var(--sidebar-text)' }}
            >
              机械臂抓取系统
            </p>
          </div>
        </div>
      </div>

      {/* 分组导航 */}
      <nav className="flex-1 px-3 py-4 space-y-4 overflow-y-auto">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter((item) => item.roles.includes(userRole));
          if (visibleItems.length === 0) return null;
          const hasActive = visibleItems.some(isItemActive);
          const isCollapsed = collapsed[group.key] === true && !hasActive;

          return (
            <div key={group.key}>
              <button
                type="button"
                onClick={() => setCollapsed((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                className="w-full flex items-center gap-2 px-3 py-1.5 rounded-lg transition-colors hover:bg-white/[0.04]"
                style={{ color: 'rgba(255,255,255,0.45)' }}
              >
                <group.icon size={12} />
                <span className="text-[10px] font-black uppercase tracking-[0.22em] flex-1 text-left">
                  {group.label}
                </span>
                <ChevronDown
                  size={12}
                  className="transition-transform duration-200"
                  style={{ transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)' }}
                />
              </button>

              {!isCollapsed && (
                <div className="mt-1 space-y-0.5">
                  {visibleItems.map((item) => {
                    const active = isItemActive(item);
                    return (
                      <button
                        key={`${item.key}-${item.configSub || item.monitorSub || 'root'}`}
                        type="button"
                        onClick={() => handleItemClick(item)}
                        title={item.hint || item.label}
                        className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl transition-all duration-150 group relative"
                        style={active ? {
                          background: 'linear-gradient(90deg, var(--sidebar-active) 0%, var(--sidebar-active-light) 100%)',
                          boxShadow: '0 0 16px var(--sidebar-glow)',
                          color: 'white'
                        } : {
                          background: 'transparent',
                          color: 'var(--sidebar-text)'
                        }}
                      >
                        {active && (
                          <div
                            className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 rounded-full"
                            style={{ background: 'var(--sidebar-accent)', boxShadow: '0 0 8px var(--sidebar-accent)' }}
                          />
                        )}
                        <item.icon
                          size={18}
                          className={active ? 'text-indigo-200' : 'text-slate-500 group-hover:text-slate-300'}
                        />
                        <span className="text-[14px] font-medium tracking-wide flex-1 text-left">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* 底部状态 */}
      <div className="px-3 pb-3">
        <div className="rounded-2xl bg-white/[0.05] border border-white/10 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">IPRIS Core</span>
            <span className="text-[10px] font-mono font-bold text-slate-500">v{appVersion}</span>
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-[10px] font-bold text-slate-400">Liquid Glass UI · 本地运行</span>
          </div>
        </div>
      </div>

      {/* 底部公告 */}
      <div className="px-3 py-4 border-t" style={{ borderColor: 'var(--sidebar-border)' }}>
        <motion.button
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
          onClick={onShowNotice}
          className="w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-all duration-200 group"
          style={{
            background: 'rgba(124, 58, 237, 0.15)',
            color: 'var(--sidebar-text)'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'rgba(124, 58, 237, 0.25)';
            e.currentTarget.style.color = 'var(--sidebar-text-hover)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'rgba(124, 58, 237, 0.15)';
            e.currentTarget.style.color = 'var(--sidebar-text)';
          }}
        >
          <div className="relative">
            <Bell size={18} className="text-indigo-400 group-hover:text-indigo-300 transition-colors" />
            {hasUnreadNotice && (
              <span
                className="absolute -top-1 -right-1 w-2 h-2 bg-rose-500 rounded-full border-2 animate-pulse"
                style={{ borderColor: 'var(--sidebar-bg)' }}
              />
            )}
          </div>
          <span className="text-[14px] font-medium tracking-wide">系统公告</span>
        </motion.button>
      </div>
    </aside>
  );
};

export default Sidebar;
