import React from 'react';
import { motion } from 'framer-motion';

interface SkeletonProps {
  className?: string;
}

export const Skeleton: React.FC<SkeletonProps> = ({ className = '' }) => (
  <motion.div
    animate={{ opacity: [0.4, 1, 0.4] }}
    transition={{ duration: 1.5, repeat: Infinity }}
    className={`bg-slate-200 rounded ${className}`}
  />
);

export const SessionListSkeleton: React.FC = () => (
  <div className="flex flex-col items-center justify-center py-10 text-center gap-2">
    {[1, 2, 3].map(i => (
      <div key={i} className="w-full px-3 py-2.5">
        <div className="flex items-start justify-between gap-1.5 mb-1">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1 mb-0.5">
              <Skeleton className="w-10 h-3 rounded" />
              <Skeleton className="w-16 h-3 rounded" />
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <Skeleton className="w-12 h-2 rounded" />
              <Skeleton className="w-8 h-2 rounded" />
              <Skeleton className="w-8 h-2 rounded" />
            </div>
          </div>
          <div className="text-right shrink-0">
            <Skeleton className="w-12 h-3 rounded mb-0.5" />
            <Skeleton className="w-10 h-2 rounded" />
          </div>
        </div>
        <Skeleton className="w-full h-0.75 rounded mt-1" />
      </div>
    ))}
  </div>
);

export const ModelListSkeleton: React.FC = () => (
  <div className="flex flex-col gap-2 p-3">
    {[1, 2, 3].map(i => (
      <div key={i} className="px-3 py-2.5">
        <div className="flex items-start justify-between gap-1.5 mb-1">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1 mb-0.5">
              <Skeleton className="w-10 h-3 rounded" />
              <Skeleton className="w-8 h-3 rounded" />
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <Skeleton className="w-16 h-2 rounded" />
              <Skeleton className="w-8 h-2 rounded" />
            </div>
          </div>
          <div className="flex flex-col gap-0.5">
            <Skeleton className="w-12 h-4 rounded" />
            <Skeleton className="w-12 h-4 rounded" />
          </div>
        </div>
      </div>
    ))}
  </div>
);

export const TaskListSkeleton: React.FC = () => (
  <div className="flex flex-col gap-2 p-4">
    {[1, 2, 3].map(i => (
      <div key={i} className="bg-white rounded-xl border border-slate-100 p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Skeleton className="w-8 h-8 rounded-lg" />
            <div>
              <Skeleton className="w-24 h-4 rounded mb-0.5" />
              <Skeleton className="w-16 h-3 rounded" />
            </div>
          </div>
          <Skeleton className="w-20 h-6 rounded-full" />
        </div>
        <Skeleton className="w-full h-12 rounded-lg" />
      </div>
    ))}
  </div>
);