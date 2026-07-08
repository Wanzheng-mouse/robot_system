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
  Cpu as CpuIcon,
  Bell,
  X
} from 'lucide-react';
import { TabKey, RoleType, ConfigSubKey, MonitorSubKey } from '../types';
import { useTranslation } from "react-i18next";

interface SidebarProps {
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  activeConfigSub: ConfigSubKey;
  onConfigSubChange: (sub: ConfigSubKey) => void;
  activeMonitorSub: MonitorSubKey;
  onMonitorSubChange: (sub: MonitorSubKey) => void;
  userRole: RoleType;
  onShowNotice: () => void;
  hasUnreadNotice?: boolean;
  onCloseMobile?: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({ 
  activeTab, 
  onTabChange, 
  activeConfigSub, 
  onConfigSubChange, 
  activeMonitorSub, 
  onMonitorSubChange, 
  userRole, 
  onShowNotice, 
  hasUnreadNotice = false,
  onCloseMobile 
}) => {
  const [isConfigExpanded, setIsConfigExpanded] = useState(false);
  const [isMonitorExpanded, setIsMonitorExpanded] = useState(true);
  const { t } = useTranslation();

  const menuItems = [
    { key: 'monitor', label: t('sidebar.monitor'), icon: Monitor, roles: ['admin', 'operator', 'engineer'], hasChildren: true },
    { key: 'teach', label: t('sidebar.teach'), icon: Box, roles: ['admin', 'engineer'] },
    { key: 'config', label: t('sidebar.config'), icon: Sliders, roles: ['admin', 'engineer'], hasChildren: true },
    { key: 'task', label: t('sidebar.task'), icon: ListChecks, roles: ['admin', 'operator'] },
    { key: 'log', label: t('sidebar.log'), icon: FileText, roles: ['admin', 'engineer'] }
  ];

  const configSubItems: { key: ConfigSubKey; label: string; icon: React.ElementType }[] = [
    { key: 'param', label: t('sidebar.configParam'), icon: SlidersHorizontal },
    { key: 'model', label: t('sidebar.configModel'), icon: Layers },
    { key: 'algorithm', label: t('sidebar.configTraining'), icon: Cpu },
    { key: 'template', label: t('sidebar.configTemplate'), icon: Target }
  ];

  const monitorSubItems: { key: MonitorSubKey; label: string; icon: React.ElementType }[] = [
    { key: 'video', label: t('sidebar.monitorVideo'), icon: Video },
    { key: 'algorithm', label: t('sidebar.monitorAlgorithm'), icon: CpuIcon }
  ];

  const filteredItems = menuItems.filter(item => item.roles.includes(userRole));

  const handleConfigClick = () => {
    onTabChange('config');
    setIsConfigExpanded(prev => !prev);
    if (onCloseMobile) onCloseMobile();
  };

  const handleConfigSubClick = (sub: ConfigSubKey) => {
    onTabChange('config');
    onConfigSubChange(sub);
    if (onCloseMobile) onCloseMobile();
  };

  const handleMonitorClick = () => {
    onTabChange('monitor');
    setIsMonitorExpanded(prev => !prev);
    if (onCloseMobile) onCloseMobile();
  };

  const handleMonitorSubClick = (sub: MonitorSubKey) => {
    onTabChange('monitor');
    onMonitorSubChange(sub);
    if (onCloseMobile) onCloseMobile();
  };

  const handleTabChange = (tab: TabKey) => {
    onTabChange(tab);
    if (onCloseMobile) onCloseMobile();
  };

  return (
    <aside
      className="w-full h-full flex flex-col shrink-0 border-r"
      style={{
        background: 'linear-gradient(180deg, var(--sidebar-bg) 0%, var(--sidebar-bg-end) 100%)',
        borderColor: 'var(--sidebar-border)'
      }}
    >
      {/* Mobile Close Button */}
      <div className="lg:hidden flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--sidebar-border)' }}>
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center"
            style={{
              background: 'linear-gradient(135deg, var(--sidebar-active) 0%, var(--sidebar-active-light) 100%)',
              boxShadow: '0 0 20px var(--sidebar-glow)'
            }}
          >
            <Hexagon className="text-white" size={20} />
          </div>
          <div>
            <h1
              className="text-white text-2xl font-black tracking-tight leading-none italic"
              style={{ fontFamily: 'var(--font-heading)' }}
            >
              IPRIS
            </h1>
          </div>
        </div>
        <button
          onClick={onCloseMobile}
          className="p-2 rounded-lg hover:bg-white/10 transition-colors text-slate-300"
          aria-label="Close menu"
        >
          <X size={24} />
        </button>
      </div>

      {/* Logo - Desktop */}
      <div className="hidden lg:flex px-5 py-6 border-b" style={{ borderColor: 'var(--sidebar-border)' }}>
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
              {t('app.subtitle')}
            </p>
          </div>
        </div>
      </div>

      {/* Navigation Menu */}
      <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
        <p
          className="text-[9px] font-bold uppercase tracking-widest px-4 mb-3"
          style={{ color: 'rgba(255,255,255,0.25)' }}
        >
          {t('sidebar.navigationMenu')}
        </p>
        {filteredItems.map((item) => {
          const isActive = activeTab === item.key;

          if (item.key === 'config') {
            return (
              <div key={item.key} className="space-y-0.5">
                <button
                  onClick={handleConfigClick}
                  className="w-full flex items-center gap-3 px-4 py-[14px] rounded-lg transition-all duration-150 group relative"
                  style={isActive ? {
                    background: 'linear-gradient(90deg, var(--sidebar-active) 0%, var(--sidebar-active-light) 100%)',
                    boxShadow: '0 0 16px var(--sidebar-glow)',
                    color: 'white'
                  } : {
                    background: 'transparent',
                    color: 'var(--sidebar-text)'
                  }}
                  onMouseEnter={e => {
                    if (!isActive) {
                      e.currentTarget.style.background = 'rgba(124, 58, 237, 0.1)';
                      e.currentTarget.style.color = 'var(--sidebar-text-hover)';
                    }
                  }}
                  onMouseLeave={e => {
                    if (!isActive) {
                      e.currentTarget.style.background = 'transparent';
                      e.currentTarget.style.color = 'var(--sidebar-text)';
                    }
                  }}
                >
                  {isActive && (
                    <div
                      className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 rounded-full"
                      style={{ background: 'var(--sidebar-accent)', boxShadow: '0 0 8px var(--sidebar-accent)' }}
                    />
                  )}
                  <item.icon
                    size={20}
                    className={isActive ? 'text-indigo-200' : 'text-slate-500 group-hover:text-slate-300'}
                  />
                  <span className="text-[15px] font-medium tracking-wide flex-1 text-left">{item.label}</span>
                  <ChevronDown
                    size={14}
                    className="text-slate-500 group-hover:text-slate-300 transition-transform duration-200"
                    style={{ transform: isConfigExpanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
                  />
                </button>

                {isConfigExpanded && (
                  <div className="ml-4 pl-3 border-l space-y-0.5 overflow-hidden" style={{ borderColor: 'rgba(124,58,237,0.12)' }}>
                    {configSubItems.map((sub) => {
                      const isSubActive = isActive && activeConfigSub === sub.key;
                      return (
                        <button
                          key={sub.key}
                          onClick={() => handleConfigSubClick(sub.key)}
                          className="w-full flex items-center gap-2 px-4 py-3 rounded-lg transition-all duration-150 group"
                          style={isSubActive ? {
                            background: 'rgba(124,58,237,0.25)',
                            color: '#A78BFA'
                          } : {
                            background: 'transparent',
                            color: 'var(--sidebar-text)'
                          }}
                          onMouseEnter={e => {
                            if (!isSubActive) {
                              e.currentTarget.style.background = 'rgba(124,58,237,0.1)';
                              e.currentTarget.style.color = 'var(--sidebar-text-hover)';
                            }
                          }}
                          onMouseLeave={e => {
                            if (!isSubActive) {
                              e.currentTarget.style.background = 'transparent';
                              e.currentTarget.style.color = 'var(--sidebar-text)';
                            }
                          }}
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

          if (item.key === 'monitor') {
            return (
              <div key={item.key} className="space-y-0.5">
                <button
                  onClick={handleMonitorClick}
                  className="w-full flex items-center gap-3 px-4 py-[14px] rounded-lg transition-all duration-150 group relative"
                  style={isActive ? {
                    background: 'linear-gradient(90deg, var(--sidebar-active) 0%, var(--sidebar-active-light) 100%)',
                    boxShadow: '0 0 16px var(--sidebar-glow)',
                    color: 'white'
                  } : {
                    background: 'transparent',
                    color: 'var(--sidebar-text)'
                  }}
                  onMouseEnter={e => {
                    if (!isActive) {
                      e.currentTarget.style.background = 'rgba(124, 58, 237, 0.1)';
                      e.currentTarget.style.color = 'var(--sidebar-text-hover)';
                    }
                  }}
                  onMouseLeave={e => {
                    if (!isActive) {
                      e.currentTarget.style.background = 'transparent';
                      e.currentTarget.style.color = 'var(--sidebar-text)';
                    }
                  }}
                >
                  {isActive && (
                    <div
                      className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 rounded-full"
                      style={{ background: 'var(--sidebar-accent)', boxShadow: '0 0 8px var(--sidebar-accent)' }}
                    />
                  )}
                  <item.icon
                    size={20}
                    className={isActive ? 'text-indigo-200' : 'text-slate-500 group-hover:text-slate-300'}
                  />
                  <span className="text-[15px] font-medium tracking-wide flex-1 text-left">{item.label}</span>
                  <ChevronDown
                    size={14}
                    className="text-slate-500 group-hover:text-slate-300 transition-transform duration-200"
                    style={{ transform: isMonitorExpanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
                  />
                </button>

                {isMonitorExpanded && (
                  <div className="ml-4 pl-3 border-l space-y-0.5 overflow-hidden" style={{ borderColor: 'rgba(124,58,237,0.12)' }}>
                    {monitorSubItems.map((sub) => {
                      const isSubActive = isActive && activeMonitorSub === sub.key;
                      return (
                        <button
                          key={sub.key}
                          onClick={() => handleMonitorSubClick(sub.key)}
                          className="w-full flex items-center gap-2 px-4 py-3 rounded-lg transition-all duration-150 group"
                          style={isSubActive ? {
                            background: 'rgba(124,58,237,0.25)',
                            color: '#A78BFA'
                          } : {
                            background: 'transparent',
                            color: 'var(--sidebar-text)'
                          }}
                          onMouseEnter={e => {
                            if (!isSubActive) {
                              e.currentTarget.style.background = 'rgba(124,58,237,0.1)';
                              e.currentTarget.style.color = 'var(--sidebar-text-hover)';
                            }
                          }}
                          onMouseLeave={e => {
                            if (!isSubActive) {
                              e.currentTarget.style.background = 'transparent';
                              e.currentTarget.style.color = 'var(--sidebar-text)';
                            }
                          }}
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
              onClick={() => handleTabChange(item.key as TabKey)}
              className="w-full flex items-center gap-3 px-4 py-[14px] rounded-lg transition-all duration-150 group relative"
              style={isActive ? {
                background: 'linear-gradient(90deg, var(--sidebar-active) 0%, var(--sidebar-active-light) 100%)',
                boxShadow: '0 0 16px var(--sidebar-glow)',
                color: 'white'
              } : {
                background: 'transparent',
                color: 'var(--sidebar-text)'
              }}
              onMouseEnter={e => {
                if (!isActive) {
                  e.currentTarget.style.background = 'rgba(124, 58, 237, 0.1)';
                  e.currentTarget.style.color = 'var(--sidebar-text-hover)';
                }
              }}
              onMouseLeave={e => {
                if (!isActive) {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = 'var(--sidebar-text)';
                }
              }}
            >
              {isActive && (
                <div
                  className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 rounded-full"
                  style={{ background: 'var(--sidebar-accent)', boxShadow: '0 0 8px var(--sidebar-accent)' }}
                />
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

      {/* Bottom Notice Button */}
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
          onMouseEnter={e => {
            e.currentTarget.style.background = 'rgba(124, 58, 237, 0.25)';
            e.currentTarget.style.color = 'var(--sidebar-text-hover)';
          }}
          onMouseLeave={e => {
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
          <span className="text-[14px] font-medium tracking-wide">{t('sidebar.systemNotice')}</span>
        </motion.button>
      </div>
    </aside>
  );
};

export default Sidebar;