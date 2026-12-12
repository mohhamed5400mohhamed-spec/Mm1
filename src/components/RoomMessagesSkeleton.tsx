import React from 'react';

interface RoomMessagesSkeletonProps {
  nightMode?: boolean;
}

const SKELETON_ROWS = [
  { nameW: 'w-24', line1W: 'w-52', line2W: 'w-32' },
  { nameW: 'w-20', line1W: 'w-64', line2W: '' },
  { nameW: 'w-28', line1W: 'w-44', line2W: 'w-24' },
  { nameW: 'w-16', line1W: 'w-56', line2W: '' },
  { nameW: 'w-24', line1W: 'w-40', line2W: 'w-28' },
];

export const RoomMessagesSkeleton: React.FC<RoomMessagesSkeletonProps> = ({ nightMode = false }) => {
  const boxBg = nightMode ? 'bg-slate-700/80' : 'bg-slate-300/80';
  const rowBg = nightMode ? 'bg-slate-800/45 border-slate-700/50' : 'bg-white/65 border-slate-200/70';

  return (
    <div
      className="space-y-2 py-1 select-none pointer-events-none"
      aria-hidden="true"
      data-testid="room-messages-skeleton"
    >
      {SKELETON_ROWS.map((row, idx) => (
        <div
          key={idx}
          className={`flex items-start gap-2 px-2.5 py-2 rounded-xl border animate-pulse ${rowBg}`}
        >
          <div className={`w-8 h-8 rounded-lg shrink-0 ${boxBg}`} />
          <div className="flex-1 min-w-0 space-y-1.5 pt-0.5">
            <div className="flex items-center gap-2">
              <div className={`h-3 rounded-md ${row.nameW} ${boxBg}`} />
              <div className={`h-2.5 w-10 rounded-md opacity-60 ${boxBg}`} />
            </div>
            <div className={`h-3.5 rounded-md ${row.line1W} max-w-full ${boxBg}`} />
            {row.line2W ? (
              <div className={`h-3 rounded-md ${row.line2W} max-w-[70%] opacity-80 ${boxBg}`} />
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
};
