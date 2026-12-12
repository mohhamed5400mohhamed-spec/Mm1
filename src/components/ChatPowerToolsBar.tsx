import React, { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  Highlighter,
  Feather,
  Search,
  Pin,
  Sparkles,
  X,
  MessageSquare
} from 'lucide-react';

export interface ChatPowerToolsBarProps {
  onInsertFormat: (prefix: string, suffix?: string) => void;
  onSendQuickGreeting: (text: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  pinnedMessage?: {
    id: string;
    username: string;
    displayName?: string;
    text: string;
  } | null;
  onUnpinMessage?: () => void;
  isPoetryMode: boolean;
  onTogglePoetryMode: () => void;
  isLight?: boolean;
  onShowToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onQuickSummarize?: () => void;
}

export const CANNED_GREETINGS = [
  'السلام عليكم ورحمة الله وبركاته 🌹',
  'أهلاً ومرحباً بالجميع، نورتوا المجلس 🦅',
  'صح لسانك وعلا شانك، كفو 👏',
  'تفضلوا تقهوا معنا، يا هلا وسهلا ☕',
  'بيض الله وجهك على هذا الكلام الطيب 👑',
  'نستأذنكم دقائق وراجعين للمجلس ⏳'
];

export const ChatPowerToolsBar: React.FC<ChatPowerToolsBarProps> = ({
  onInsertFormat,
  onSendQuickGreeting,
  searchQuery,
  onSearchChange,
  pinnedMessage,
  onUnpinMessage,
  isPoetryMode,
  onTogglePoetryMode,
  isLight = false,
  onShowToast,
  onQuickSummarize
}) => {
  const [showGreetingsMenu, setShowGreetingsMenu] = useState(false);
  const [showSearchBox, setShowSearchBox] = useState(false);
  const greetingsMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showGreetingsMenu) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (greetingsMenuRef.current && !greetingsMenuRef.current.contains(e.target as Node)) {
        setShowGreetingsMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowGreetingsMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showGreetingsMenu]);

  return (
    <div className="w-full space-y-1.5" dir="rtl">
      {/* 1. Pinned Message Banner (If Any) */}
      {pinnedMessage && (
        <div
          className={`rounded-xl p-2.5 flex items-center justify-between shadow-sm animate-fade-in border ${
            isLight
              ? 'bg-gradient-to-r from-amber-50 via-white to-amber-50 border-amber-300 text-slate-900'
              : 'bg-gradient-to-r from-amber-950/70 via-slate-900 to-amber-950/70 border-amber-500/40'
          }`}
        >
          <div className="flex items-center gap-2 overflow-hidden">
            <div className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/20 text-amber-400'}`}>
              <Pin className="w-3.5 h-3.5" />
            </div>
            <div className="text-xs truncate">
              <span className={`font-bold ml-1.5 ${isLight ? 'text-amber-800' : 'text-amber-400'}`}>
                رسالة مثبتة من {pinnedMessage.displayName || pinnedMessage.username}:
              </span>
              <span className={isLight ? 'text-slate-800' : 'text-slate-200'}>{pinnedMessage.text}</span>
            </div>
          </div>
          {onUnpinMessage && (
            <button
              onClick={onUnpinMessage}
              className={`p-1 rounded-md transition-colors shrink-0 ${isLight ? 'text-slate-500 hover:text-rose-600' : 'text-slate-400 hover:text-rose-400'}`}
              title="فك تثبيت الرسالة"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* 2. Message Search Box (Expandable) */}
      {showSearchBox && (
        <div
          className={`rounded-xl p-2 flex items-center gap-2 animate-fade-in shadow-sm border ${
            isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-slate-900 border-slate-700'
          }`}
        >
          <Search className={`w-4 h-4 shrink-0 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="بحث فوري في الرسائل والأسماء..."
            className={`flex-1 bg-transparent text-xs focus:outline-none ${isLight ? 'text-slate-900 placeholder:text-slate-400' : 'text-white placeholder:text-slate-500'}`}
            autoFocus
          />
          {searchQuery && (
            <button
              onClick={() => onSearchChange('')}
              className={`text-xs px-1.5 ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-slate-400 hover:text-white'}`}
            >
              مسح
            </button>
          )}
          <button
            onClick={() => {
              setShowSearchBox(false);
              onSearchChange('');
            }}
            className={`p-1 ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-slate-400 hover:text-white'}`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 3. Text Formatting and Quick Actions Toolbar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-1.5 border rounded-xl px-2.5 py-1.5 backdrop-blur-sm text-xs ${
          isLight
            ? 'bg-white/95 border-slate-300 text-slate-800 shadow-xs'
            : 'bg-slate-900/90 border-slate-800 text-slate-300'
        }`}
      >
        {/* Left Formatting Buttons */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => onInsertFormat('**', '**')}
            title="نص عريض (Bold)"
            className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-700 hover:text-amber-700' : 'hover:bg-slate-800 text-slate-400 hover:text-amber-400'}`}
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onInsertFormat('*', '*')}
            title="نص مائل (Italic)"
            className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-700 hover:text-amber-700' : 'hover:bg-slate-800 text-slate-400 hover:text-amber-400'}`}
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onInsertFormat('~~', '~~')}
            title="نص مشطوب (Strikethrough)"
            className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-700 hover:text-amber-700' : 'hover:bg-slate-800 text-slate-400 hover:text-amber-400'}`}
          >
            <Strikethrough className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onInsertFormat('`', '`')}
            title="كود برمجي أو اقتباس مميز"
            className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-700 hover:text-amber-700' : 'hover:bg-slate-800 text-slate-400 hover:text-amber-400'}`}
          >
            <Code className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onInsertFormat('==', '==')}
            title="تمييز بلون أصفر فاقع"
            className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-700 hover:text-amber-700' : 'hover:bg-slate-800 text-slate-400 hover:text-amber-400'}`}
          >
            <Highlighter className="w-3.5 h-3.5" />
          </button>

          <span className={`w-px h-3.5 mx-1 ${isLight ? 'bg-slate-300' : 'bg-slate-800'}`} />

          {/* Poetry Mode Toggle */}
          <button
            type="button"
            onClick={onTogglePoetryMode}
            title="وضع كتابة الشعر العربي المنظم"
            className={`px-2 py-1 rounded-lg flex items-center gap-1 transition-all ${
              isPoetryMode
                ? isLight
                  ? 'bg-amber-100 text-amber-900 border border-amber-400 font-bold'
                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold'
                : isLight
                ? 'hover:bg-slate-100 text-slate-700 hover:text-slate-950'
                : 'hover:bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Feather className={`w-3.5 h-3.5 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
            <span className="text-[11px]">وضع القصائد</span>
          </button>
        </div>

        {/* Right Action Buttons */}
        <div className="flex flex-wrap items-center gap-1.5 relative">
          {onQuickSummarize && (
            <button
              type="button"
              onClick={onQuickSummarize}
              title="تلخيص آخر محادثات الغرفة عبر البوت الذكي (/ملخص)"
              className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 border transition-colors cursor-pointer ${
                isLight
                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300'
                  : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/35'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span className="hidden sm:inline">ملخص</span>
            </button>
          )}
          {/* Quick Greetings Dropdown */}
          <div className="relative" ref={greetingsMenuRef}>
            <button
              type="button"
              onClick={() => setShowGreetingsMenu(!showGreetingsMenu)}
              className={`px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border transition-colors ${
                isLight
                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
              }`}
            >
              <MessageSquare className={`w-3 h-3 ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} />
              <span>ردود سريعة</span>
            </button>

            {showGreetingsMenu && (
              <div
                className={`absolute bottom-full left-0 mb-2 w-64 rounded-xl shadow-2xl p-1.5 space-y-1 z-30 animate-fade-in border ${
                  isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-slate-900 border-slate-700'
                }`}
              >
                <div className={`text-[10px] px-2 py-1 font-semibold border-b ${isLight ? 'text-slate-600 border-slate-200' : 'text-slate-400 border-slate-800'}`}>
                  نماذج الردود والترحيب الفوري
                </div>
                {CANNED_GREETINGS.map((msg, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      onSendQuickGreeting(msg);
                      setShowGreetingsMenu(false);
                      onShowToast('تم إرسال الرد السريع!', 'success');
                    }}
                    className={`w-full text-right px-2.5 py-1.5 rounded-lg text-[11px] transition-colors flex items-center justify-between ${
                      isLight
                        ? 'text-slate-800 hover:bg-slate-100 hover:text-amber-700'
                        : 'text-slate-200 hover:bg-slate-800 hover:text-amber-300'
                    }`}
                  >
                    <span className="truncate">{msg}</span>
                    <span className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-slate-500'}`}>إرسال</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Search Toggle */}
          <button
            type="button"
            onClick={() => setShowSearchBox(!showSearchBox)}
            title="بحث في المحادثة"
            className={`p-1.5 rounded-lg transition-colors ${
              showSearchBox || searchQuery
                ? isLight
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-amber-500/20 text-amber-400'
                : isLight
                ? 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
                : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
