
import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Video,
  Box,
  Sliders,
  ListChecks,
  FileText,
  Hexagon,
  ChevronDown,
  SlidersHorizontal,
  Layers,
  Cpu,
  Target,
  Monitor,
  Cpu as CpuIcon
} from 'lucide-react';
import { TabKey, RoleType, ConfigSubKey, MonitorSubKey } from '../types';

interface SidebarProps {
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  activeConfigSub: ConfigSubKey;
  onConfigSubChange: (sub: ConfigSubKey) => void;
  activeMonitorSub: MonitorSubKey;
  onMonitorSubChange: (sub: MonitorSubKey) => void;
  userRole: RoleType;
}

const Sidebar: React.FC<SidebarProps> = ({ activeTab, onTabChange, activeConfigSub, onConfigSubChange, activeMonitorSub, onMonitorSubChange, userRole }) => {
  const [isConfigExpanded, setIsConfigExpanded] = useState(false);
  const [isMonitorExpanded, setIsMonitorExpanded] = useState(true);

  const menuItems = [
    { key: 'monitor', label: '可视化监控', icon: Monitor, roles: ['admin', 'operator', 'engineer'], hasChildren: true },
    { key: 'teach', label: '示教器控制', icon: Box, roles: ['admin', 'engineer'] },
    { key: 'config', label: '系统配置', icon: Sliders, roles: ['admin', 'engineer'], hasChildren: true },
    { key: 'task', label: '任务管理', icon: ListChecks, roles: ['admin', 'operator'] },
    { key: 'log', label: '诊断日志', icon: FileText, roles: ['admin', 'engineer'] }
  ];

  const configSubItems: { key: ConfigSubKey; label: string; icon: React.ElementType }[] = [
    { key: 'param', label: '参数配置', icon: SlidersHorizontal },
    { key: 'model', label: '模型管理', icon: Layers },
    { key: 'algorithm', label: '模型训练', icon: Cpu },
    { key: 'template', label: '模板库', icon: Target }
  ];

  const monitorSubItems: { key: MonitorSubKey; label: string; icon: React.ElementType }[] = [
    { key: 'video', label: '视频监控', icon: Video },
    { key: 'algorithm', label: '算法监控', icon: CpuIcon }
  ];

  const filteredItems = menuItems.filter(item => item.roles.includes(userRole));

  const handleConfigClick = () => {
    onTabChange('config');
    setIsConfigExpanded(prev => !prev);
  };

  const handleConfigSubClick = (sub: ConfigSubKey) => {
    onTabChange('config');
    onConfigSubChange(sub);
  };

  const handleMonitorClick = () => {
    onTabChange('monitor');
    setIsMonitorExpanded(prev => !prev);
  };

  const handleMonitorSubClick = (sub: MonitorSubKey) => {
    onTabChange('monitor');
    onMonitorSubChange(sub);
  };

  return (
    <aside className="w-56 bg-gradient-to-b from-slate-900 to-slate-950 text-slate-300 flex flex-col shrink-0 border-r border-slate-800/50">
      {/* 标志部分 */}
      <div className="px-5 py-6 border-b border-slate-800/60">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-gradient-to-br from-indigo-500 to-violet-600 rounded-xl flex items-center justify-center shadow-lg shadow-indigo-500/25">
            <Hexagon className="text-white" size={24} />
          </div>
          <div>
            <h1 className="text-white text-[28px] font-black tracking-tight leading-none italic">IPRIS</h1>
            <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-widest mt-0.5">机械臂抓取系统</p>
          </div>
        </div>
      </div>

      {/* 导航菜单 */}
      <nav className="flex-1 px-3 py-5 space-y-1">
        <p className="text-[9px] font-bold text-slate-600 uppercase tracking-widest px-4 mb-3">导航菜单</p>
        {filteredItems.map((item) => {
          const isActive = activeTab === item.key;

          // 系统配置菜单（保持原有逻辑）
          if (item.key === 'config') {
            return (
              <div key={item.key} className="space-y-0.5">
                <button
                  onClick={handleConfigClick}
                  className={`w-full flex items-center gap-3 px-4 py-[14px] rounded-lg transition-all duration-150 group relative ${
                    isActive
                      ? 'bg-gradient-to-r from-indigo-600/80 to-indigo-700/80 text-white shadow-md shadow-indigo-900/30'
                      : 'hover:bg-slate-800/50 text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {isActive && (
                    <div className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-indigo-400 rounded-full shadow-lg shadow-indigo-400/50" />
                  )}
                  <item.icon
                    size={20}
                    className={isActive ? 'text-indigo-200' : 'text-slate-500 group-hover:text-slate-300'}
                  />
                  <span className="text-[15px] font-medium tracking-wide flex-1 text-left">{item.label}</span>
                  <ChevronDown
                    size={14}
                    className={`text-slate-500 group-hover:text-slate-300 transition-transform duration-200 ${isConfigExpanded ? 'rotate-180' : ''}`}
                  />
                </button>

                {/* 二级菜单 */}
                {isConfigExpanded && (
                  <div className="ml-4 pl-3 border-l border-slate-800 space-y-0.5 overflow-hidden">
                    {configSubItems.map((sub) => {
                      const isSubActive = isActive && activeConfigSub === sub.key;
                      return (
                        <button
                          key={sub.key}
                          onClick={() => handleConfigSubClick(sub.key)}
                          className={`w-full flex items-center gap-2 px-4 py-3 rounded-lg transition-all duration-150 group ${
                            isSubActive
                              ? 'bg-indigo-600/30 text-indigo-300'
                              : 'text-slate-500 hover:bg-slate-800/40 hover:text-slate-200'
                          }`}
                        >
                          <sub.icon
                            size={16}
                            className={isSubActive ? 'text-indigo-400' : 'text-slate-600 group-hover:text-slate-400'}
                          />
                          <span className="text-[14px] font-medium">{sub.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          // 可视化监控菜单（视频监控/算法监控子菜单）
          if (item.key === 'monitor') {
            return (
              <div key={item.key} className="space-y-0.5">
                <button
                  onClick={handleMonitorClick}
                  className={`w-full flex items-center gap-3 px-4 py-[14px] rounded-lg transition-all duration-150 group relative ${
                    isActive
                      ? 'bg-gradient-to-r from-indigo-600/80 to-indigo-700/80 text-white shadow-md shadow-indigo-900/30'
                      : 'hover:bg-slate-800/50 text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {isActive && (
                    <div className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-indigo-400 rounded-full shadow-lg shadow-indigo-400/50" />
                  )}
                  <item.icon
                    size={20}
                    className={isActive ? 'text-indigo-200' : 'text-slate-500 group-hover:text-slate-300'}
                  />
                  <span className="text-[15px] font-medium tracking-wide flex-1 text-left">{item.label}</span>
                  <ChevronDown
                    size={14}
                    className={`text-slate-500 group-hover:text-slate-300 transition-transform duration-200 ${isMonitorExpanded ? 'rotate-180' : ''}`}
                  />
                </button>

                {/* 二级菜单 */}
                {isMonitorExpanded && (
                  <div className="ml-4 pl-3 border-l border-slate-800 space-y-0.5 overflow-hidden">
                    {monitorSubItems.map((sub) => {
                      const isSubActive = isActive && activeMonitorSub === sub.key;
                      return (
                        <button
                          key={sub.key}
                          onClick={() => handleMonitorSubClick(sub.key)}
                          className={`w-full flex items-center gap-2 px-4 py-3 rounded-lg transition-all duration-150 group ${
                            isSubActive
                              ? 'bg-indigo-600/30 text-indigo-300'
                              : 'text-slate-500 hover:bg-slate-800/40 hover:text-slate-200'
                          }`}
                        >
                          <sub.icon
                            size={16}
                            className={isSubActive ? 'text-indigo-400' : 'text-slate-600 group-hover:text-slate-400'}
                          />
                          <span className="text-[14px] font-medium">{sub.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          return (
            <button
              key={item.key}
              onClick={() => onTabChange(item.key as TabKey)}
              className={`w-full flex items-center gap-3 px-4 py-[14px] rounded-lg transition-all duration-150 group relative ${
                isActive
                  ? 'bg-gradient-to-r from-indigo-600/80 to-indigo-700/80 text-white shadow-md shadow-indigo-900/30'
                  : 'hover:bg-slate-800/50 text-slate-400 hover:text-slate-100'
              }`}
            >
              {isActive && (
                <div className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-indigo-400 rounded-full shadow-lg shadow-indigo-400/50" />
              )}
              <item.icon
                size={20}
                className={isActive ? 'text-indigo-200' : 'text-slate-500 group-hover:text-slate-300'}
              />
              <span className="text-[15px] font-medium tracking-wide flex-1 text-left">{item.label}</span>
            </button>
          );
        })}
      </nav>

    </aside>
  );
};

export default Sidebar;
