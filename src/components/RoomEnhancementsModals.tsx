import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Hand,
  Headphones,
  Loader2,
  Maximize2,
  MessageSquare,
  Mic,
  Minimize2,
  Pause,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldOff,
  Tv,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { getAudioContextConstructor } from '../types/domExtensions';
import type {
  Message,
  PinnedRoomMessageItem,
  RaiseHandEntry,
  RoomPoll,
  WatchTogetherState
} from '../types/chat';
import {
  extractYouTubeVideoId,
  getYouTubeEmbedUrl,
  getYouTubeThumbnailUrl,
  type YouTubeVideoInfo
} from '../utils/youtube';
import { getApiBaseUrl } from '../utils/apiBase';
import { isAudioMediaUrl, isVideoMediaUrl } from '../utils/mediaUrl';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import { pauseKeepAliveAudio } from '../utils/connectionKeepAlive';
import { useEscapeKey } from '../utils/useEscapeKey';

export const MultiPinnedBar: React.FC<{
  pins: PinnedRoomMessageItem[];
  canManage: boolean;
  onJumpToMessage?: (id: string) => void;
  onUnpin?: (id: string) => void;
}> = ({ pins, canManage, onJumpToMessage, onUnpin }) => {
  const [expanded, setExpanded] = useState(false);
  if (!pins || pins.length === 0) return null;

  const visiblePins = expanded ? pins : [pins[0]];

  return (
    <div className="bg-amber-500/10 border-b border-amber-500/25 px-3 py-1.5 shrink-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Pin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <button
            type="button"
            onClick={() => onJumpToMessage?.(visiblePins[0].id)}
            className="text-right truncate text-xs text-amber-100 hover:text-amber-300 font-semibold flex-1"
          >
            <strong className="text-amber-400 ml-1">{visiblePins[0].username}:</strong>
            {visiblePins[0].text}
          </button>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {pins.length > 1 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="px-2 py-0.5 rounded-lg bg-amber-500/20 text-amber-300 text-[10px] font-bold flex items-center gap-1"
            >
              <span>{pins.length} مثبتة</span>
              {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          )}
          {canManage && onUnpin && (
            <button
              type="button"
              onClick={() => onUnpin(visiblePins[0].id)}
              className="p-1 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
              title="إلغاء التثبيت"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      {expanded && pins.length > 1 && (
        <div className="mt-1.5 space-y-1 border-t border-amber-500/15 pt-1.5">
          {pins.slice(1).map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => onJumpToMessage?.(p.id)}
                className="text-right truncate text-slate-200 hover:text-amber-300 flex-1"
              >
                <strong className="text-amber-400 ml-1">{p.username}:</strong>
                {p.text}
              </button>
              {canManage && onUnpin && (
                <button
                  type="button"
                  onClick={() => onUnpin(p.id)}
                  className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

type RoomSearchMediaFilter = 'all' | 'image' | 'video' | 'audio' | 'link';

const highlightMatchText = (text: string, query: string): React.ReactNode => {
  const q = query.trim();
  if (!q || !text) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'ig');
  const parts = text.split(regex);
  if (parts.length === 1) return text;
  const qLower = q.toLowerCase();
  return parts.map((part, idx) =>
    part.toLowerCase() === qLower ? (
      <mark key={idx} className="bg-amber-400/35 text-amber-200 rounded px-0.5 font-bold">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
};

export const RoomSearchModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  messages: Message[];
  onSelectMessage?: (msg: Message) => void;
}> = ({ isOpen, onClose, messages, onSelectMessage }) => {
  const [query, setQuery] = useState('');
  const [authorFilter, setAuthorFilter] = useState('');
  const [mediaFilter, setMediaFilter] = useState<RoomSearchMediaFilter>('all');

  const matchesMediaType = (m: Message, filter: RoomSearchMediaFilter): boolean => {
    if (filter === 'all') return true;
    const url = m.mediaUrl || '';
    const hasAudio = Boolean(m.voiceNote?.audioUrl) || m.mediaType === 'audio' || (url ? isAudioMediaUrl(url) : false);
    const hasVideo =
      m.mediaType === 'video' ||
      (url ? isVideoMediaUrl(url) : false) ||
      Boolean(m.mediaAlbum?.some((item) => typeof item !== 'string' && item.mediaType === 'video'));
    const hasImage =
      m.mediaType === 'image' ||
      m.mediaType === 'sticker' ||
      Boolean(m.mediaAlbum?.length) ||
      (Boolean(url) && !hasVideo && !hasAudio);
    const hasLink = /https?:\/\/\S+/i.test(m.text || '');

    if (filter === 'audio') return hasAudio;
    if (filter === 'video') return hasVideo;
    if (filter === 'image') return hasImage;
    if (filter === 'link') return hasLink;
    return true;
  };

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const a = authorFilter.trim().toLowerCase();
    if (!q && !a && mediaFilter === 'all') {
      return messages.filter((m) => !m.isDeleted).slice(-25).reverse();
    }
    return messages
      .filter((m) => {
        if (m.isDeleted) return false;
        if (!matchesMediaType(m, mediaFilter)) return false;
        if (a && !m.username.toLowerCase().includes(a) && !(m.displayName || '').toLowerCase().includes(a)) return false;
        if (q && !(m.text || '').toLowerCase().includes(q) && !m.username.toLowerCase().includes(q) && !(m.displayName || '').toLowerCase().includes(q)) return false;
        return true;
      })
      .slice(-60)
      .reverse();
  }, [messages, query, authorFilter, mediaFilter]);

  useEscapeKey(isOpen, onClose);

  if (!isOpen) return null;

  const filterButtons: Array<{ id: RoomSearchMediaFilter; label: string }> = [
    { id: 'all', label: 'الكل' },
    { id: 'image', label: '🖼️ صور' },
    { id: 'video', label: '🎬 فيديو' },
    { id: 'audio', label: '🎙️ صوتيات' },
    { id: 'link', label: '🔗 روابط' }
  ];

  return (
    <div className="fixed inset-0 z-[9985] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 p-4 text-right shadow-2xl flex flex-col max-h-[82dvh]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2 text-amber-400 font-extrabold text-sm">
            <Search className="w-4 h-4" />
            <span>البحث المتقدم داخل الغرفة</span>
            <span className="text-[10px] font-mono text-slate-400 tabular-nums">({results.length})</span>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث بكلمة أو جملة..."
            className="px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-500"
          />
          <input
            type="text"
            value={authorFilter}
            onChange={(e) => setAuthorFilter(e.target.value)}
            placeholder="تصفية حسب اسم العضو..."
            className="px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
          {filterButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setMediaFilter(btn.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                mediaFilter === btn.id
                  ? 'bg-amber-500 text-black border-amber-400 shadow-xs'
                  : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-800'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        <div className="mt-3 flex-1 overflow-y-auto modal-scroll-container space-y-2">
          {results.length === 0 ? (
            <div className="text-center text-xs text-slate-400 py-8">لا توجد نتائج مطابقة</div>
          ) : (
            results.map((m) => {
              const snippet =
                m.text ||
                (m.voiceNote?.audioUrl
                  ? '🎙️ ملاحظة صوتية'
                  : m.mediaType === 'video'
                    ? '🎬 مقطع فيديو'
                    : m.mediaAlbum?.length
                      ? `🖼️ ألبوم (${m.mediaAlbum.length} وسائط)`
                      : '🖼️ مرفق وسائط');
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onSelectMessage?.(m);
                    onClose();
                  }}
                  className="w-full text-right p-2.5 rounded-xl bg-slate-800/70 hover:bg-slate-800 border border-slate-700/60 transition cursor-pointer"
                >
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="font-bold text-amber-400">
                      {highlightMatchText(m.displayName || m.username, authorFilter || query)}
                    </span>
                    <span className="text-slate-400 tabular-nums">{m.time}</span>
                  </div>
                  <p className="text-xs text-slate-200 line-clamp-2">{highlightMatchText(snippet, query)}</p>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export const RoomThreadDrawer: React.FC<{
  rootMessage: Message | null;
  allMessages: Message[];
  onClose: () => void;
  onSendThreadReply: (text: string, root: Message) => void;
}> = ({ rootMessage, allMessages, onClose, onSendThreadReply }) => {
  const [replyText, setReplyText] = useState('');
  useEscapeKey(Boolean(rootMessage), onClose);

  if (!rootMessage) return null;

  const threadMessages = allMessages.filter(
    (m) => m.replyThreadId === rootMessage.id || m.replyTo?.id === rootMessage.id
  );

  return (
    <div className="fixed inset-0 z-[9985] bg-black/70 backdrop-blur-sm flex items-center justify-end" onClick={onClose}>
      <div className="w-full max-w-md h-full bg-slate-900 border-r border-slate-700 p-4 flex flex-col text-right shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2 text-amber-400 font-extrabold text-sm">
            <MessageSquare className="w-4 h-4" />
            <span>سلسلة الردود ({threadMessages.length})</span>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs">
          <div className="font-bold text-amber-300 mb-1">{rootMessage.displayName || rootMessage.username}</div>
          <p className="text-slate-100">{rootMessage.text || 'مرفق وسائط'}</p>
        </div>

        <div className="mt-3 flex-1 overflow-y-auto modal-scroll-container space-y-2">
          {threadMessages.length === 0 ? (
            <div className="text-center text-xs text-slate-400 py-8">لا توجد ردود في هذه السلسلة بعد — كن أول من يرد!</div>
          ) : (
            threadMessages.map((m) => (
              <div key={m.id} className="p-2.5 rounded-xl bg-slate-800/80 border border-slate-700/70 text-xs">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold text-sky-300">{m.displayName || m.username}</span>
                  <span className="text-[10px] text-slate-400">{m.time}</span>
                </div>
                <p className="text-slate-200">{m.text}</p>
              </div>
            ))
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!replyText.trim()) return;
            onSendThreadReply(replyText.trim(), rootMessage);
            setReplyText('');
          }}
          className="mt-3 flex gap-2"
        >
          <input
            type="text"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder="أضف رداً للسلسلة..."
            className="flex-1 px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-500"
          />
          <button type="submit" className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-extrabold text-xs">
            إرسال
          </button>
        </form>
      </div>
    </div>
  );
};

export const RoomPollsModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  polls: RoomPoll[];
  currentUsername: string;
  canCreate: boolean;
  canCloseAny?: boolean;
  onCreatePoll: (question: string, options: string[]) => void;
  onVote: (pollId: string, optionId: string) => void;
  onClosePoll: (pollId: string) => void;
}> = ({ isOpen, onClose, polls, currentUsername, canCreate, canCloseAny = false, onCreatePoll, onVote, onClosePoll }) => {
  const [question, setQuestion] = useState('');
  const [optInputs, setOptInputs] = useState(['', '']);
  useEscapeKey(isOpen, onClose);

  if (!isOpen) return null;

  const userLower = currentUsername.toLowerCase();

  return (
    <div className="fixed inset-0 z-[9985] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-4 text-right shadow-2xl flex flex-col max-h-[85dvh]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2 text-indigo-400 font-extrabold text-sm">
            <BarChart3 className="w-4 h-4" />
            <span>استطلاعات الغرفة المباشرة</span>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg bg-slate-800 text-slate-300">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-3 flex-1 overflow-y-auto modal-scroll-container space-y-3">
          {canCreate && (
            <div className="p-3 rounded-xl bg-slate-800/70 border border-indigo-500/30 space-y-2">
              <div className="text-xs font-bold text-indigo-300">إنشاء تصويت جديد</div>
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="اكتب سؤال التصويت..."
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
              />
              {optInputs.map((val, idx) => (
                <input
                  key={idx}
                  type="text"
                  value={val}
                  onChange={(e) => {
                    const next = [...optInputs];
                    next[idx] = e.target.value;
                    setOptInputs(next);
                  }}
                  placeholder={`الخيار ${idx + 1}`}
                  className="w-full px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                />
              ))}
              <div className="flex items-center justify-between gap-2">
                {optInputs.length < 4 && (
                  <button
                    type="button"
                    onClick={() => setOptInputs((o) => [...o, ''])}
                    className="flex items-center gap-1 text-[11px] text-indigo-300 font-bold"
                  >
                    <Plus className="w-3.5 h-3.5" /> إضافة خيار
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const cleaned = optInputs.map((s) => s.trim()).filter(Boolean);
                    if (!question.trim() || cleaned.length < 2) return;
                    onCreatePoll(question.trim(), cleaned);
                    setQuestion('');
                    setOptInputs(['', '']);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-bold mr-auto"
                >
                  نشر التصويت
                </button>
              </div>
            </div>
          )}

          {polls.length === 0 ? (
            <div className="text-center text-xs text-slate-400 py-6">لا توجد استطلاعات في هذه الغرفة حالياً</div>
          ) : (
            polls.map((poll) => {
              const totalVotes = poll.options.reduce((acc, o) => acc + o.voters.length, 0);
              return (
                <div key={poll.id} className="p-3 rounded-xl bg-slate-800/80 border border-slate-700 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-white">{poll.question}</span>
                    {poll.isClosed ? (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-slate-700/80 text-slate-300 font-bold shrink-0">
                        مغلق
                      </span>
                    ) : (canCreate || canCloseAny || poll.createdBy.toLowerCase() === userLower) ? (
                      <button
                        type="button"
                        onClick={() => onClosePoll(poll.id)}
                        className="text-[10px] px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold shrink-0 cursor-pointer"
                      >
                        إغلاق
                      </button>
                    ) : null}
                  </div>
                  <div className="space-y-1.5">
                    {poll.options.map((opt) => {
                      const pct = totalVotes > 0 ? Math.round((opt.voters.length / totalVotes) * 100) : 0;
                      const votedMe = opt.voters.includes(userLower);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={poll.isClosed}
                          onClick={() => onVote(poll.id, opt.id)}
                          className={`relative w-full overflow-hidden rounded-xl border p-2 text-right text-xs transition ${
                            votedMe ? 'border-indigo-400 bg-indigo-500/15' : 'border-slate-700 bg-slate-900/70 hover:bg-slate-800'
                          }`}
                        >
                          <div
                            className="absolute inset-y-0 right-0 bg-indigo-500/25 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                          <div className="relative flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-100 flex items-center gap-1">
                              {votedMe && <CheckCircle2 className="w-3.5 h-3.5 text-indigo-400" />}
                              {opt.text}
                            </span>
                            <span className="text-[11px] font-extrabold text-indigo-300 tabular-nums">
                              {pct}% ({opt.voters.length})
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export const RaiseHandQueueModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  queue: RaiseHandEntry[];
  myUsername: string;
  canApprove: boolean;
  onRequestHand: () => void;
  onCancelHand: () => void;
  onApprove: (username: string) => void;
  onDismiss: (username: string) => void;
}> = ({ isOpen, onClose, queue, myUsername, canApprove, onRequestHand, onCancelHand, onApprove, onDismiss }) => {
  useEscapeKey(isOpen, onClose);

  if (!isOpen) return null;
  const iAmInQueue = queue.some((q) => q.username.toLowerCase() === myUsername.toLowerCase());

  return (
    <div className="fixed inset-0 z-[9985] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-4 text-right shadow-2xl space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between pb-2 border-b border-slate-800">
          <div className="flex items-center gap-2 text-amber-400 font-extrabold text-sm">
            <Hand className="w-4 h-4" />
            <span>طابور طلب المايك ({queue.length})</span>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg bg-slate-800 text-slate-300">
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={iAmInQueue ? onCancelHand : onRequestHand}
          className={`w-full py-2.5 rounded-xl font-extrabold text-xs transition ${
            iAmInQueue
              ? 'bg-rose-500/20 border border-rose-500/40 text-rose-300'
              : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
          }`}
        >
          {iAmInQueue ? 'إنزال اليد وإلغاء الطلب' : '✋ رفع اليد لطلب المايك'}
        </button>

        <div className="max-h-60 overflow-y-auto modal-scroll-container space-y-2">
          {queue.length === 0 ? (
            <div className="text-center text-xs text-slate-400 py-6">لا يوجد أعضاء في قائمة الانتظار حالياً</div>
          ) : (
            queue.map((entry, idx) => (
              <div key={entry.username} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/80 border border-slate-700">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-black flex items-center justify-center">
                    {idx + 1}
                  </span>
                  <span className="text-xs font-bold text-white">{entry.displayName || entry.username}</span>
                </div>
                {canApprove && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onApprove(entry.username)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500 text-slate-950 text-[11px] font-extrabold"
                    >
                      منح المايك
                    </button>
                    <button
                      type="button"
                      onClick={() => onDismiss(entry.username)}
                      className="px-2 py-1 rounded-lg bg-slate-700 text-slate-300 text-[11px]"
                    >
                      تجاهل
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export const WatchTogetherModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  state: WatchTogetherState | null;
  currentUsername: string;
  canStart: boolean;
  canPull: boolean;
  isFolded: boolean;
  onSetFolded: (folded: boolean) => void;
  onSync: (payload: { videoId: string; title: string; isPlaying: boolean; positionSeconds: number }) => void;
  onPullBroadcast: () => void;
}> = ({
  isOpen,
  onClose,
  state,
  currentUsername,
  canStart,
  canPull,
  isFolded,
  onSetFolded,
  onSync,
  onPullBroadcast
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [errorState, setErrorState] = useState<{ open: boolean; msg: string }>({ open: false, msg: '' });
  const urlError = isOpen && errorState.open ? errorState.msg : '';
  const setUrlError = (msg: string) => setErrorState({ open: isOpen, msg });
  const [isCompact, setIsCompact] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<YouTubeVideoInfo[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  const hasVideo = Boolean(state?.videoId);
  const hostName = (state?.hostUsername || state?.updatedBy || '').trim();
  const hostDisplay = (state?.hostDisplayName || hostName).trim();
  const isHost = Boolean(
    hasVideo &&
      hostName &&
      currentUsername &&
      hostName.toLowerCase() === currentUsername.trim().toLowerCase()
  );
  const canControlPlayer = hasVideo ? isHost : canStart;
  const showAdminPullBtn = Boolean(hasVideo && !isHost && canPull);

  // Floating position state (draggable anywhere on screen without blocking chat)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoBoxRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; initX: number; initY: number; dragging: boolean }>({
    startX: 0,
    startY: 0,
    initX: 0,
    initY: 0,
    dragging: false
  });

  // Track current playback position & video key so iframe stays mounted & synced even when folded
  const computeEffectiveServerPos = useCallback(
    (s: Pick<WatchTogetherState, 'videoId' | 'isPlaying' | 'positionSeconds' | 'positionSec' | 'updatedAt'> | null): number => {
    if (!s || !s.videoId) return 0;
    const base = Math.max(0, Number(s.positionSeconds ?? s.positionSec ?? 0) || 0);
    if (!s.isPlaying || !s.updatedAt) return Math.floor(base);
    const elapsed = Math.max(0, (Date.now() - s.updatedAt) / 1000);
    return Math.floor(base + elapsed);
  }, []);

  const localPositionRef = useRef<number>(isOpen && state?.videoId ? computeEffectiveServerPos(state) : 0);
  const hasLocalTimeRef = useRef<boolean>(false);
  const loadedVideoIdRef = useRef<string>('');
  const loadedControlsRef = useRef<boolean>(false);
  const iframeReadyRef = useRef<boolean>(false);
  const playerStateRef = useRef<number>(-1);
  const suppressIframeSyncUntilRef = useRef<number>(0);

  const sendIframeCommand = useCallback((func: string, args: unknown[] = []) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func, args }),
        '*'
      );
    } catch {}
  }, []);

  const clampPosToViewport = useCallback((candidate: { x: number; y: number } | null): { x: number; y: number } | null => {
    if (!candidate || typeof window === 'undefined') return candidate;
    const el = containerRef.current;
    const w = el?.offsetWidth || (isFolded ? 275 : isCompact ? 245 : Math.min(window.innerWidth - 16, 385));
    const h = el?.offsetHeight || (isFolded ? 48 : 260);
    const maxX = Math.max(8, window.innerWidth - w - 8);
    const maxY = Math.max(8, window.innerHeight - h - 8);
    return {
      x: Math.max(8, Math.min(maxX, candidate.x)),
      y: Math.max(8, Math.min(maxY, candidate.y))
    };
  }, [isCompact, isFolded]);

  useEffect(() => {
    if (!isOpen) return;
    const handleResize = () => {
      setPos((prev) => clampPosToViewport(prev));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isOpen, clampPosToViewport]);

  // Re-clamp when switching between folded/compact/normal sizes
  useEffect(() => {
    if (!isOpen) return;
    const id = requestAnimationFrame(() => {
      setPos((prev) => clampPosToViewport(prev));
    });
    return () => cancelAnimationFrame(id);
  }, [isOpen, isCompact, isFolded, clampPosToViewport]);

  const watchVideoId = state?.videoId || '';
  const watchIsPlaying = Boolean(state?.isPlaying);
  const watchPositionSec = Math.max(0, Number(state?.positionSeconds ?? state?.positionSec ?? 0) || 0);
  const watchUpdatedAt = Number(state?.updatedAt || 0);
  const watchTitle = state?.title || 'مشاهدة جماعية متزامنة';
  const watchKey = isOpen && watchVideoId ? `${watchVideoId}:${isHost ? '1' : '0'}` : '';
  const computedInitialIframeSrc = watchKey
    ? (() => {
        const baseEmbed = getYouTubeEmbedUrl(watchVideoId, watchIsPlaying, isHost);
        const startSec = Math.floor(watchPositionSec);
        return `${baseEmbed}${startSec > 0 ? `&start=${startSec}` : ''}`;
      })()
    : '';
  const [watchPlaybackUi, setWatchPlaybackUi] = useState<{
    key: string;
    localMuted: boolean;
    needsAudioUnlock: boolean;
  }>({ key: '', localMuted: false, needsAudioUnlock: false });
  const iframeSrc = computedInitialIframeSrc;
  const localMuted = watchPlaybackUi.key === watchKey ? watchPlaybackUi.localMuted : false;
  const needsAudioUnlock = watchPlaybackUi.key === watchKey ? watchPlaybackUi.needsAudioUnlock : false;
  const setLocalMuted = useCallback(
    (muted: boolean) =>
      setWatchPlaybackUi((prev) => ({
        key: watchKey,
        localMuted: muted,
        needsAudioUnlock: prev.key === watchKey ? prev.needsAudioUnlock : false
      })),
    [watchKey]
  );
  const setNeedsAudioUnlock = useCallback(
    (unlock: boolean) =>
      setWatchPlaybackUi((prev) => ({
        key: watchKey,
        localMuted: prev.key === watchKey ? prev.localMuted : false,
        needsAudioUnlock: unlock
      })),
    [watchKey]
  );

  const effectiveNeedsAudioUnlock = Boolean(
    isOpen && hasVideo && watchIsPlaying && !isHost && !localMuted && needsAudioUnlock
  );

  // Manage iframe ref sync & postMessage commands without unmounting iframe when folded/compact
  useEffect(() => {
    if (!watchVideoId || !isOpen) {
      loadedVideoIdRef.current = '';
      loadedControlsRef.current = false;
      iframeReadyRef.current = false;
      hasLocalTimeRef.current = false;
      playerStateRef.current = -1;
      localPositionRef.current = 0;
      return;
    }

    const serverPos = computeEffectiveServerPos({
      videoId: watchVideoId,
      isPlaying: watchIsPlaying,
      positionSeconds: watchPositionSec,
      updatedAt: watchUpdatedAt
    });
    const shouldShowControls = isHost;
    if (loadedVideoIdRef.current !== watchVideoId || loadedControlsRef.current !== shouldShowControls) {
      loadedVideoIdRef.current = watchVideoId;
      loadedControlsRef.current = shouldShowControls;
      iframeReadyRef.current = false;
      hasLocalTimeRef.current = false;
      playerStateRef.current = -1;
      localPositionRef.current = serverPos;
      suppressIframeSyncUntilRef.current = Date.now() + 1800;
    } else if (iframeRef.current?.contentWindow) {
      suppressIframeSyncUntilRef.current = Date.now() + 1400;
      sendIframeCommand(watchIsPlaying ? 'playVideo' : 'pauseVideo', []);
      if (Math.abs(localPositionRef.current - serverPos) > 3.5) {
        localPositionRef.current = serverPos;
        sendIframeCommand('seekTo', [serverPos, true]);
      }
    }
  }, [
    isOpen,
    isHost,
    watchVideoId,
    watchIsPlaying,
    watchPositionSec,
    watchUpdatedAt,
    computeEffectiveServerPos,
    sendIframeCommand
  ]);

  // Detect browser autoplay blocking so listeners get a one-tap button if needed
  useEffect(() => {
    if (!isOpen || !hasVideo || !watchIsPlaying || isHost || localMuted) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (playerStateRef.current !== 1 && playerStateRef.current !== 3) {
        setNeedsAudioUnlock(true);
      }
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [isOpen, hasVideo, watchVideoId, watchIsPlaying, isHost, localMuted, setNeedsAudioUnlock]);

  // Listen to YouTube IFrame postMessage infoDelivery / onStateChange
  useEffect(() => {
    if (!isOpen || !state?.videoId) return;
    const onMessage = (ev: MessageEvent) => {
      if (!ev.origin || (!ev.origin.includes('youtube.com') && !ev.origin.includes('youtube-nocookie.com'))) return;
      try {
        const parsed = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
        if (parsed?.event === 'onReady') {
          iframeReadyRef.current = true;
          suppressIframeSyncUntilRef.current = Date.now() + 1200;
          const targetSec = computeEffectiveServerPos(state);
          if (Math.abs(localPositionRef.current - targetSec) > 3.5) {
            localPositionRef.current = targetSec;
            sendIframeCommand('seekTo', [targetSec, true]);
          }
          if (localMuted) {
            sendIframeCommand('mute', []);
          }
          sendIframeCommand(state?.isPlaying ? 'playVideo' : 'pauseVideo', []);
        } else if (parsed?.event === 'infoDelivery' && parsed?.info) {
          iframeReadyRef.current = true;
          if (typeof parsed.info.currentTime === 'number') {
            hasLocalTimeRef.current = true;
            localPositionRef.current = parsed.info.currentTime;
          }
          if (typeof parsed.info.playerState === 'number') {
            playerStateRef.current = parsed.info.playerState;
            if (parsed.info.playerState === 1) {
              setNeedsAudioUnlock(false);
            }
            if (
              isHost &&
              Date.now() > suppressIframeSyncUntilRef.current &&
              (parsed.info.playerState === 1 || parsed.info.playerState === 2)
            ) {
              const nowPlaying = parsed.info.playerState === 1;
              if (nowPlaying !== Boolean(state.isPlaying)) {
                onSync({
                  videoId: state.videoId,
                  title: state.title || 'مشاهدة جماعية',
                  isPlaying: nowPlaying,
                  positionSeconds: hasLocalTimeRef.current
                    ? Math.max(0, Math.floor(localPositionRef.current))
                    : computeEffectiveServerPos(state)
                });
              }
            }
          }
        } else if (parsed?.event === 'onStateChange' && typeof parsed?.info === 'number') {
          iframeReadyRef.current = true;
          playerStateRef.current = parsed.info;
          if (parsed.info === 1) {
            setNeedsAudioUnlock(false);
          }
        }
      } catch {}
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isOpen, isHost, state, localMuted, onSync, computeEffectiveServerPos, sendIframeCommand, setNeedsAudioUnlock]);

  const handleToggleLocalMute = useCallback(() => {
    const nextMuted = !localMuted;
    setLocalMuted(nextMuted);
    if (nextMuted) {
      sendIframeCommand('mute', []);
      setNeedsAudioUnlock(false);
    } else {
      sendIframeCommand('unMute', []);
      if (state?.isPlaying) {
        sendIframeCommand('playVideo', []);
      }
      setNeedsAudioUnlock(false);
    }
  }, [localMuted, sendIframeCommand, state?.isPlaying, setLocalMuted, setNeedsAudioUnlock]);

  const handleUnlockAudio = useCallback(() => {
    setLocalMuted(false);
    setNeedsAudioUnlock(false);
    const targetSec = computeEffectiveServerPos(state);
    if (targetSec > 0) {
      sendIframeCommand('seekTo', [targetSec, true]);
    }
    sendIframeCommand('unMute', []);
    sendIframeCommand('playVideo', []);
  }, [computeEffectiveServerPos, sendIframeCommand, state, setLocalMuted, setNeedsAudioUnlock]);

  const handleFullscreenViewer = useCallback(() => {
    const el = videoBoxRef.current || iframeRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => {});
    }
  }, []);

  // Coordinate WatchTogether audio focus with FloatingMediaPlayer, VoicePlayer, KeepAlive, and OS calls
  useEffect(() => {
    const mediaId = 'watch-together-room-player';
    const shouldHoldAudioFocus = Boolean(isOpen && hasVideo && watchIsPlaying && !localMuted);
    if (!shouldHoldAudioFocus) {
      mediaSessionManager.deactivateMedia(mediaId);
      return;
    }

    pauseKeepAliveAudio();
    mediaSessionManager.activateMedia({
      id: mediaId,
      kind: 'watch-together',
      title: watchTitle,
      artist: hostDisplay ? `بث: ${hostDisplay} • شات حسان برو` : 'شات حسان برو',
      album: 'المشاهدة الجماعية',
      artworkUrl: watchVideoId ? getYouTubeThumbnailUrl(watchVideoId) : '/pwa-192x192.png',
      currentTime:
        localPositionRef.current ||
        computeEffectiveServerPos({
          videoId: watchVideoId,
          isPlaying: watchIsPlaying,
          positionSeconds: watchPositionSec,
          updatedAt: watchUpdatedAt
        }),
      isPlaying: true,
      onPlay: () => {
        setLocalMuted(false);
        setNeedsAudioUnlock(false);
        sendIframeCommand('unMute', []);
        if (watchIsPlaying) {
          sendIframeCommand('playVideo', []);
        }
      },
      onPause: () => {
        setLocalMuted(true);
        setNeedsAudioUnlock(false);
        sendIframeCommand('mute', []);
      },
      onStop: () => {
        setLocalMuted(true);
        sendIframeCommand('mute', []);
        mediaSessionManager.deactivateMedia(mediaId);
      },
      onInterruptPause: () => {
        sendIframeCommand('mute', []);
      },
      onInterruptResume: () => {
        if (!localMuted) {
          sendIframeCommand('unMute', []);
          if (watchIsPlaying) {
            sendIframeCommand('playVideo', []);
          }
        }
      }
    });
  }, [
    isOpen,
    hasVideo,
    watchVideoId,
    watchTitle,
    watchIsPlaying,
    watchPositionSec,
    watchUpdatedAt,
    localMuted,
    hostDisplay,
    computeEffectiveServerPos,
    sendIframeCommand,
    setLocalMuted,
    setNeedsAudioUnlock
  ]);

  const ytSearchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      try {
        ytSearchAbortRef.current?.abort();
      } catch {}
      mediaSessionManager.deactivateMedia('watch-together-room-player');
    };
  }, []);

  const handleDragStart = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('a') || target.closest('input')) return;

    const el = containerRef.current;
    const rect = el?.getBoundingClientRect() || { left: 12, top: 56 };
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: rect.left,
      initY: rect.top,
      dragging: true
    };

    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current.dragging) return;
      const dx = ev.clientX - dragRef.current.startX;
      const dy = ev.clientY - dragRef.current.startY;
      const curEl = containerRef.current;
      const width = curEl?.offsetWidth || 320;
      const height = curEl?.offsetHeight || 60;
      const maxX = Math.max(8, window.innerWidth - width - 8);
      const maxY = Math.max(8, window.innerHeight - height - 8);
      setPos({
        x: Math.max(8, Math.min(maxX, dragRef.current.initX + dx)),
        y: Math.max(8, Math.min(maxY, dragRef.current.initY + dy))
      });
    };

    const onUp = () => {
      dragRef.current.dragging = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, []);

  const extractYtId = (raw: string): string => {
    const fromUtil = extractYouTubeVideoId(raw);
    if (fromUtil) return fromUtil;
    const trimmed = raw.trim();
    return /^[A-Za-z0-9_-]{11}$/.test(trimmed) ? trimmed : '';
  };

  const handlePlayUrl = () => {
    if (!canControlPlayer) return;
    const vid = extractYtId(urlInput);
    if (!vid) {
      setUrlError('يرجى لصق رابط يوتيوب صالح أو استخدام زر البحث.');
      return;
    }
    setUrlError('');
    onSync({ videoId: vid, title: 'مشاهدة جماعية', isPlaying: true, positionSeconds: 0 });
    setUrlInput('');
    setShowSearch(false);
    if (isFolded) onSetFolded(false);
  };

  const handleYouTubeSearch = async () => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchError('اكتب اسم الفيديو أو كلمة البحث أولاً.');
      return;
    }
    try {
      ytSearchAbortRef.current?.abort();
    } catch {}
    const controller = new AbortController();
    ytSearchAbortRef.current = controller;
    setIsSearching(true);
    setSearchError('');
    try {
      const apiBase = getApiBaseUrl();
      const res = await fetch(`${apiBase}/api/youtube-search?q=${encodeURIComponent(q)}`, {
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list = Array.isArray(data?.results) ? data.results : [];
      setSearchResults(list);
      if (list.length === 0) {
        setSearchError('لم يتم العثور على نتائج مطابقة، جرب كلمات أخرى.');
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setSearchError('تعذر البحث في يوتيوب حالياً، يمكنك لصق الرابط مباشرة.');
    } finally {
      if (ytSearchAbortRef.current === controller) {
        ytSearchAbortRef.current = null;
        setIsSearching(false);
      }
    }
  };

  if (!isOpen) return null;

  // Default centered-top floating style if user hasn't dragged yet
  const positionStyle: React.CSSProperties = pos
    ? { left: `${pos.x}px`, top: `${pos.y}px` }
    : { top: '56px', left: '50%', transform: 'translateX(-50%)' };

  const expandedWidthClass = isCompact
    ? 'w-[min(70vw,255px)]'
    : 'w-[min(94vw,390px)]';

  return (
    <div
      ref={containerRef}
      style={positionStyle}
      dir="rtl"
      className="fixed z-[9968] pointer-events-auto max-w-[calc(100vw-16px)] select-none"
      data-testid="watch-together-floating-window"
    >
      <div
        onPointerDown={isFolded ? handleDragStart : undefined}
        title={isFolded ? 'اسحب للتحريك في أي مكان ⠿' : undefined}
        className={
          isFolded
            ? 'flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-slate-950/95 border-2 border-rose-500 text-white shadow-2xl backdrop-blur-md cursor-grab active:cursor-grabbing touch-none max-w-[94vw]'
            : `${expandedWidthClass} rounded-2xl bg-slate-900/95 border-2 border-rose-500/70 text-right shadow-2xl backdrop-blur-md overflow-hidden transition-all duration-150 flex flex-col`
        }
      >
        {/* Draggable Header Bar (Expanded mode) */}
        {!isFolded && (
          <div
            onPointerDown={handleDragStart}
            className="px-2.5 py-2 bg-gradient-to-l from-slate-900 via-rose-950/70 to-slate-900 border-b border-slate-800 flex items-center justify-between gap-1.5 cursor-grab active:cursor-grabbing touch-none"
            title="اسحب من هنا لتحريك النافذة في أي مكان فوق الشات ⠿"
          >
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span className="text-rose-400 font-mono text-xs shrink-0">⠿</span>
              <Tv className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span className="text-rose-300 font-extrabold text-[11px] sm:text-xs truncate">
                {isCompact ? 'مشاهدة متزامنة' : 'المشاهدة الجماعية المتزامنة'}
              </span>
              {hasVideo && state?.isPlaying && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" title="يعمل ومزامن الآن" />
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setIsCompact((v) => !v)}
                className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 cursor-pointer"
                title={isCompact ? 'توسيع النافذة للحجم العادي' : 'تصغير النافذة قليلاً'}
                aria-label={isCompact ? 'توسيع النافذة' : 'تصغير النافذة قليلاً'}
              >
                {isCompact ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
              </button>

              {hasVideo && (
                <button
                  type="button"
                  onClick={() => onSetFolded(true)}
                  className="px-1.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[10px] font-bold flex items-center gap-0.5 cursor-pointer"
                  title="طي النافذة للاستماع للصوت فقط"
                  aria-label="طي النافذة"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  {!isCompact && <span>طي</span>}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  if (hasVideo && isHost) {
                    onSetFolded(true);
                  } else {
                    onClose();
                  }
                }}
                className="p-1 rounded-lg bg-slate-800 hover:bg-rose-600/40 text-slate-300 hover:text-white cursor-pointer"
                title={hasVideo && isHost ? 'طي النافذة (لإيقاف البث اضغط إغلاق البث بالأسفل)' : 'إخفاء النافذة عني'}
                aria-label="إخفاء"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Folded Capsule Start Info */}
        {isFolded && (
          <>
            <span className="text-rose-400 font-mono text-xs px-0.5 cursor-grab shrink-0">⠿</span>
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                hasVideo && state?.isPlaying ? 'bg-emerald-400 animate-ping' : 'bg-rose-400'
              }`}
            />
            {!hasVideo && <Tv className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
          </>
        )}

        {/* Body & Persistent Video Viewport (stays visible as a compact mini thumbnail when folded so mobile browsers keep playing smoothly) */}
        <div
          className={
            isFolded
              ? (hasVideo ? 'shrink-0' : 'hidden')
              : `${isCompact ? 'p-1.5 space-y-1.5' : 'p-2.5 sm:p-3 space-y-2.5'} max-h-[75dvh] overflow-y-auto modal-scroll-container`
          }
        >
          {/* Host URL Input + Mobile-Safe Buttons + YouTube Search Toggle */}
          {!isFolded && canControlPlayer && !isCompact && (
            <div className="space-y-2">
              <div className="w-full min-w-0">
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (urlError) setUrlError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handlePlayUrl();
                    }
                  }}
                  placeholder="ألصق رابط يوتيوب للمشاهدة مع الغرفة..."
                  className="w-full min-w-0 px-2.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-rose-500"
                />
              </div>
              <div className="flex items-center gap-1.5 w-full min-w-0">
                <button
                  type="button"
                  onClick={handlePlayUrl}
                  className="flex-1 min-w-0 px-2.5 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-extrabold flex items-center justify-center gap-1 cursor-pointer truncate"
                >
                  <Play className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">تشغيل للجميع</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSearch((v) => !v)}
                  className={`px-2.5 py-2 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1 cursor-pointer shrink-0 transition ${
                    showSearch
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-slate-600'
                  }`}
                  title="البحث عن فيديو في يوتيوب"
                >
                  <Search className="w-3.5 h-3.5 shrink-0" />
                  <span>بحث يوتيوب</span>
                </button>
              </div>
              {urlError && <div className="text-[11px] text-rose-400 font-bold">{urlError}</div>}

              {/* Inline YouTube Search Panel */}
              {showSearch && (
                <div className="p-2 rounded-xl bg-slate-950/80 border border-slate-700/80 space-y-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleYouTubeSearch();
                        }
                      }}
                      placeholder="ابحث عن فيديو أو أنشودة أو شيلة..."
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-500"
                    />
                    <button
                      type="button"
                      disabled={isSearching}
                      onClick={handleYouTubeSearch}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-xs font-black shrink-0 cursor-pointer flex items-center gap-1"
                    >
                      {isSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                      <span>بحث</span>
                    </button>
                  </div>

                  {searchError && <div className="text-[11px] text-amber-300">{searchError}</div>}

                  {searchResults.length > 0 && (
                    <div className="max-h-44 overflow-y-auto modal-scroll-container space-y-1.5 pr-0.5">
                      {searchResults.map((v) => (
                        <div
                          key={v.id}
                          className="flex items-center gap-2 p-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-800 border border-slate-700/70"
                        >
                          <img
                            src={v.thumbnail || getYouTubeThumbnailUrl(v.id)}
                            alt={v.title}
                            className="w-14 h-10 rounded object-cover shrink-0 bg-black"
                            loading="lazy"
                          />
                          <div className="min-w-0 flex-1 text-right">
                            <div className="text-[11px] font-bold text-white line-clamp-1">{v.title}</div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {v.channelTitle || 'يوتيوب'} {v.duration ? `• ${v.duration}` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onSync({ videoId: v.id, title: v.title || 'مشاهدة جماعية', isPlaying: true, positionSeconds: 0 });
                              setShowSearch(false);
                              if (isFolded) onSetFolded(false);
                            }}
                            className="px-2 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[10px] font-black shrink-0 cursor-pointer"
                          >
                            تشغيل ▶
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Video Player Viewport (kept mounted & visible in mini thumbnail when folded so playback stays active) */}
          {hasVideo ? (
            <div className={isFolded ? '' : 'space-y-1.5'}>
              <div
                ref={videoBoxRef}
                className={
                  isFolded
                    ? 'relative w-12 h-7 rounded-md overflow-hidden bg-black border border-rose-500/40 pointer-events-none shrink-0'
                    : 'relative aspect-video w-full rounded-xl overflow-hidden bg-black border border-slate-800'
                }
              >
                {iframeSrc && (
                  <iframe
                    ref={iframeRef}
                    title="Watch Together"
                    src={iframeSrc}
                    onLoad={() => {
                      try {
                        iframeRef.current?.contentWindow?.postMessage('{"event":"listening","id":1,"channel":"widget"}', '*');
                        iframeRef.current?.contentWindow?.postMessage(
                          '{"event":"command","func":"addEventListener","args":["onReady"]}',
                          '*'
                        );
                        iframeRef.current?.contentWindow?.postMessage(
                          '{"event":"command","func":"addEventListener","args":["onStateChange"]}',
                          '*'
                        );
                        if (localMuted) {
                          sendIframeCommand('mute', []);
                        }
                      } catch {}
                    }}
                    className={`w-full h-full border-0 ${!isHost || isFolded ? 'pointer-events-none' : ''}`}
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                  />
                )}

                {!isHost && !isFolded && (
                  <div className="absolute inset-x-0 bottom-0 p-1.5 bg-gradient-to-t from-black/85 via-black/40 to-transparent flex items-center justify-between gap-2 pointer-events-auto">
                    <span className="px-2 py-0.5 rounded-full bg-black/70 text-[10px] font-bold text-slate-200 border border-white/10">
                      👁️ وضع المشاهدة والاستماع فقط
                    </span>
                    <div className="flex items-center gap-1">
                      {effectiveNeedsAudioUnlock && (
                        <button
                          type="button"
                          onClick={handleUnlockAudio}
                          className="px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10px] font-black cursor-pointer animate-pulse"
                        >
                          🔊 تشغيل الصوت
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleFullscreenViewer}
                        className="p-1 rounded-lg bg-black/70 hover:bg-slate-800 text-white cursor-pointer"
                        title="ملء الشاشة"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {!isFolded && (
                <>
                  {/* Video title & broadcaster info */}
                  {!isCompact && (
                    <div className="text-[11px] font-bold text-white truncate px-0.5" title={state?.title}>
                      {state?.title || 'مشاهدة جماعية متزامنة'}
                    </div>
                  )}

                  {/* Compact / Normal Footer Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-300">
                    <span className="truncate max-w-[145px]">
                      {isHost ? (
                        <strong className="text-emerald-400">أنت المتحكم بالبث 🎬</strong>
                      ) : (
                        <>
                          البث بواسطة: <strong className="text-amber-300">{hostDisplay}</strong>
                        </>
                      )}
                    </span>

                    {isHost ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            onSync({
                              videoId: state!.videoId,
                              title: state!.title || 'مشاهدة جماعية',
                              isPlaying: !state!.isPlaying,
                              positionSeconds: hasLocalTimeRef.current
                                ? Math.max(0, Math.floor(localPositionRef.current))
                                : computeEffectiveServerPos(state)
                            })
                          }
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold flex items-center gap-1 cursor-pointer"
                          title={state?.isPlaying ? 'إيقاف مؤقت للجميع' : 'تشغيل للجميع'}
                        >
                          {state?.isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                          {!isCompact && <span>{state?.isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}</span>}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onSync({
                              videoId: state!.videoId,
                              title: state!.title || 'مشاهدة جماعية',
                              isPlaying: Boolean(state?.isPlaying),
                              positionSeconds: hasLocalTimeRef.current
                                ? Math.max(0, Math.floor(localPositionRef.current))
                                : computeEffectiveServerPos(state)
                            })
                          }
                          className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 cursor-pointer"
                          title="مزامنة التوقيت الحالي مع الجميع"
                        >
                          <RefreshCw className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSync({ videoId: '', title: '', isPlaying: false, positionSeconds: 0 });
                            onClose();
                          }}
                          className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-extrabold cursor-pointer"
                          title="إغلاق وإنهاء البث للجميع"
                        >
                          {isCompact ? 'إغلاق' : 'إغلاق البث'}
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={handleToggleLocalMute}
                          className={`px-2 py-1 rounded-lg font-bold flex items-center gap-1 cursor-pointer ${
                            localMuted
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                              : 'bg-slate-800 hover:bg-slate-700 text-emerald-300'
                          }`}
                          title={localMuted ? 'إلغاء كتم الصوت محلياً' : 'كتم الصوت محلياً'}
                        >
                          {localMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                          {!isCompact && <span>{localMuted ? 'مكتوم' : 'الصوت'}</span>}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSetFolded(true)}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 font-bold flex items-center gap-1 cursor-pointer"
                          title="طي النافذة مع استمرار سماع الصوت"
                        >
                          <ChevronUp className="w-3 h-3" />
                          {!isCompact && <span>طي للاستماع</span>}
                        </button>
                        {showAdminPullBtn && (
                          <button
                            type="button"
                            onClick={onPullBroadcast}
                            className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-extrabold flex items-center gap-1 cursor-pointer"
                            title="سحب وإنهاء البث إدارياً"
                          >
                            <ShieldOff className="w-3 h-3" />
                            <span>سحب البث</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            !isFolded && (
              <div className="text-center text-xs text-slate-400 py-5 px-2">
                {canStart
                  ? 'ألصق رابط يوتيوب أو اضغط "بحث يوتيوب" لبدء البث المتزامن في الغرفة.'
                  : 'لا يوجد بث مشاهدة جماعية نشط حالياً في هذه الغرفة.'}
              </div>
            )
          )}
        </div>

        {/* Folded Capsule End Controls & Title */}
        {isFolded && (
          <>
            <div className="min-w-0 flex flex-col leading-tight">
              <span className="text-[11px] font-extrabold truncate max-w-[100px] sm:max-w-[155px]">
                {hasVideo ? (state?.title || 'مشاهدة جماعية متزامنة') : 'المشاهدة الجماعية'}
              </span>
              {hasVideo && hostDisplay && (
                <span className="text-[9px] text-amber-300/90 font-bold truncate max-w-[100px] sm:max-w-[155px]">
                  بث: {hostDisplay}
                </span>
              )}
            </div>

            {hasVideo && effectiveNeedsAudioUnlock && !isHost && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleUnlockAudio();
                }}
                className="px-2 py-0.5 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10px] font-black flex items-center gap-1 cursor-pointer shrink-0 animate-pulse"
                title="انقر لتفعيل صوت البث"
              >
                <Volume2 className="w-3 h-3" />
                <span>تشغيل الصوت</span>
              </button>
            )}

            {hasVideo && !isHost && !effectiveNeedsAudioUnlock && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleLocalMute();
                }}
                className={`p-1 rounded-full cursor-pointer shrink-0 ${
                  localMuted
                    ? 'bg-rose-500/25 text-rose-300 hover:bg-rose-500/35'
                    : 'bg-slate-800 text-emerald-300 hover:bg-slate-700'
                }`}
                title={localMuted ? 'تشغيل الصوت محلياً' : 'كتم الصوت محلياً'}
              >
                {localMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            )}

            {hasVideo && isHost && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSync({
                    videoId: state!.videoId,
                    title: state!.title || 'مشاهدة جماعية',
                    isPlaying: !state!.isPlaying,
                    positionSeconds: hasLocalTimeRef.current
                      ? Math.max(0, Math.floor(localPositionRef.current))
                      : computeEffectiveServerPos(state)
                  });
                }}
                className="p-1 rounded-full bg-slate-800 hover:bg-slate-700 text-amber-300 cursor-pointer shrink-0"
                title={state?.isPlaying ? 'إيقاف مؤقت للجميع' : 'تشغيل للجميع'}
              >
                {state?.isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              </button>
            )}

            {hasVideo && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSetFolded(false);
                }}
                className="px-2 py-0.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-black flex items-center gap-1 cursor-pointer shrink-0"
                title="فتح نافذة الفيديو للمشاهدة"
              >
                <Eye className="w-3 h-3" />
                <span>مشاهدة</span>
              </button>
            )}

            {showAdminPullBtn && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPullBroadcast();
                }}
                className="px-2 py-0.5 rounded-full bg-red-600 hover:bg-red-500 text-white text-[10px] font-black flex items-center gap-0.5 cursor-pointer shrink-0"
                title="سحب وإنهاء البث إدارياً"
              >
                <ShieldOff className="w-3 h-3" />
                <span>سحب</span>
              </button>
            )}

            {hasVideo && isHost ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSync({ videoId: '', title: '', isPlaying: false, positionSeconds: 0 });
                  onClose();
                }}
                className="px-2 py-0.5 rounded-full bg-rose-700 hover:bg-rose-600 text-white text-[10px] font-black cursor-pointer shrink-0"
                title="إغلاق وإنهاء البث للجميع"
              >
                إغلاق
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
                className="p-1 rounded-full hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 cursor-pointer shrink-0"
                title="إخفاء النافذة عني"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export const PreFlightMicCheckModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onProceedToMic: () => void;
}> = ({ isOpen, onClose, onProceedToMic }) => {
  if (!isOpen) return null;
  return <PreFlightMicCheckModalContent onClose={onClose} onProceedToMic={onProceedToMic} />;
};

const PreFlightMicCheckModalContent: React.FC<{
  onClose: () => void;
  onProceedToMic: () => void;
}> = ({ onClose, onProceedToMic }) => {
  const [level, setLevel] = useState(0);
  const [testing, setTesting] = useState(true);
  const [err, setErr] = useState('');
  const [proceeding, setProceeding] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    let active = true;
    const startCheck = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const AudioCtx = getAudioContextConstructor();
        if (!AudioCtx) {
          throw new Error('AudioContext unsupported');
        }
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (!active) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          setLevel(Math.min(100, Math.round((sum / data.length) * 1.4)));
          rafRef.current = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        if (active) {
          setErr('تعذر الوصول إلى الميكروفون؛ تأكد من منح الإذن في المتصفح.');
          setTesting(false);
        }
      }
    };
    startCheck();
    return () => {
      active = false;
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  useEscapeKey(true, onClose);

  return (
    <div className="fixed inset-0 z-[9990] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-slate-900 border border-slate-700 p-4 text-right shadow-2xl space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-emerald-400 font-extrabold text-sm">
            <Headphones className="w-4 h-4" />
            <span>فحص المايك قبل الصعود</span>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg bg-slate-800 text-slate-300">
            <X className="w-4 h-4" />
          </button>
        </div>

        {err ? (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200">{err}</div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>مستوى التقاط الصوت:</span>
              <span className="font-extrabold text-emerald-400 tabular-nums">{level}%</span>
            </div>
            <div className="h-3 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-l from-emerald-400 to-teal-500 transition-all duration-75"
                style={{ width: `${level}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-400">
              {testing ? 'تحدث الآن للتأكد من أن المؤشر يتحرك بنعومة قبل الصعود للمايك.' : 'جاهز.'}
            </p>
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            disabled={proceeding}
            onClick={async () => {
              if (proceeding) return;
              setProceeding(true);
              if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
              }
              const hadStream = Boolean(streamRef.current);
              streamRef.current?.getTracks().forEach((t) => t.stop());
              streamRef.current = null;
              if (audioCtxRef.current) {
                await audioCtxRef.current.close().catch(() => {});
                audioCtxRef.current = null;
              }
              if (hadStream) {
                await new Promise((resolve) => setTimeout(resolve, 140));
              }
              onClose();
              onProceedToMic();
            }}
            className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5"
          >
            <Mic className="w-4 h-4" />
            <span>{proceeding ? 'جاري التجهيز...' : 'الصعود للمايك الآن'}</span>
          </button>
          <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold">
            إلغاء
          </button>
        </div>
      </div>
    </div>
  );
};
