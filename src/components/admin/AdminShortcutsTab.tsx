import React, { useState } from 'react';
import {
  Zap,
  Sparkles,
  PlusCircle,
  Check,
  Search,
  Edit3,
  Trash2,
  X
} from 'lucide-react';
import { ChatShortcut, DEFAULT_PRESET_SHORTCUTS, expandClientShortcuts } from '../../utils/chatShortcuts';
import type { OpenConfirmDialogFn } from './adminTypes';

export interface AdminShortcutsTabProps {
  shortcuts: ChatShortcut[];
  onAddShortcut?: (trigger: string, replacement: string) => void;
  onDeleteShortcut?: (shortcutId: string) => void;
  onUpdateShortcut?: (id: string, trigger: string, replacement: string) => void;
  openConfirmDialog: OpenConfirmDialogFn;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const AdminShortcutsTab: React.FC<AdminShortcutsTabProps> = ({
  shortcuts,
  onAddShortcut,
  onDeleteShortcut,
  onUpdateShortcut,
  openConfirmDialog,
  showToast
}) => {
  const [shortcutSubTab, setShortcutSubTab] = useState<'manage' | 'tester'>('manage');
  const [shortcutTriggerInput, setShortcutTriggerInput] = useState('');
  const [shortcutReplacementInput, setShortcutReplacementInput] = useState('');
  const [shortcutSearchQuery, setShortcutSearchQuery] = useState('');
  const [editingShortcut, setEditingShortcut] = useState<ChatShortcut | null>(null);
  const [editTriggerInput, setEditTriggerInput] = useState('');
  const [editReplacementInput, setEditReplacementInput] = useState('');
  const [testShortcutText, setTestShortcutText] = useState('نورت');

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs bg-slate-50 text-black">
      <div className="p-3 bg-amber-50 rounded-2xl border border-amber-300 shadow-2xs space-y-1">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-700">
              <Zap className="w-4 h-4 fill-amber-500" />
            </div>
            <div>
              <h4 className="font-black text-sm text-black">قائمة اختصارات الشات الذكية ⚡</h4>
              <p className="text-[10px] text-slate-700">استبدال تلقائي فوري للكلمات والرموز بالجمل الكاملة</p>
            </div>
          </div>
          <span className="text-[10px] bg-white text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full font-bold">
            {shortcuts.length} اختصار نشط
          </span>
        </div>
        <p className="text-[11px] text-slate-700 leading-relaxed pt-1">
          أضف اختصاراتك يدوياً هنا؛ بمجرد كتابة رمز الاختصار (مثال: <strong className="text-amber-800">نورت</strong> أو <strong className="text-amber-800">ن</strong>) في أي مكان بالشات يتم استبداله فوراً بالجملة البديلة المحددة (مثال: <strong className="text-amber-800">نورت الشات بطلتك الحلوه</strong> أو <strong className="text-amber-800">نورتو يالي دخلتو</strong>).
        </p>
      </div>

      <div className="flex rounded-xl bg-white p-1 border border-slate-200 shadow-2xs gap-1">
        <button
          onClick={() => setShortcutSubTab('manage')}
          className={`flex-1 py-1.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            shortcutSubTab === 'manage'
              ? 'bg-amber-600 text-white shadow-sm'
              : 'text-slate-700 hover:text-black hover:bg-slate-100'
          }`}
        >
          <Sparkles className={`w-3.5 h-3.5 ${shortcutSubTab === 'manage' ? 'text-amber-100' : 'text-amber-600'}`} />
          <span>إدارة وإضافة الاختصارات ({shortcuts.length})</span>
        </button>
        <button
          onClick={() => setShortcutSubTab('tester')}
          className={`flex-1 py-1.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            shortcutSubTab === 'tester'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-700 hover:text-black hover:bg-slate-100'
          }`}
        >
          <Zap className={`w-3.5 h-3.5 ${shortcutSubTab === 'tester' ? 'text-indigo-100' : 'text-indigo-600'}`} />
          <span>مختبر التجربة الحية 🧪</span>
        </button>
      </div>

      {shortcutSubTab === 'manage' ? (
        <div className="space-y-3">
          <div className="p-3 bg-white rounded-2xl border border-slate-200 space-y-2.5 shadow-2xs">
            <div className="font-bold text-xs text-black flex items-center gap-1.5">
              <PlusCircle className="w-4 h-4 text-amber-700" />
              <span>إضافة اختصار جديد يدوياً:</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-black block">اسم / رمز الاختصار:</label>
                <input
                  type="text"
                  placeholder="مثال: نورت  أو  ن"
                  value={shortcutTriggerInput}
                  onChange={(e) => setShortcutTriggerInput(e.target.value)}
                  className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 focus:border-amber-500 text-black font-bold outline-none"
                />
              </div>

              <div className="sm:col-span-2 space-y-1">
                <label className="text-[10px] font-bold text-black block">الجملة أو النص البديل الكامل:</label>
                <input
                  type="text"
                  placeholder="مثال: نورت الشات بطلتك الحلوه 🌹  أو  نورتو يالي دخلتو 🌟"
                  value={shortcutReplacementInput}
                  onChange={(e) => setShortcutReplacementInput(e.target.value)}
                  className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 focus:border-amber-500 text-black outline-none"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                const cleanTrig = shortcutTriggerInput.trim();
                const cleanRepl = shortcutReplacementInput.trim();
                if (!cleanTrig || !cleanRepl) {
                  showToast('يرجى كتابة رمز الاختصار والجملة البديلة كاملة', 'error');
                  return;
                }
                if (onAddShortcut) {
                  onAddShortcut(cleanTrig, cleanRepl);
                  setShortcutTriggerInput('');
                  setShortcutReplacementInput('');
                  showToast(`تم حفظ وتفعيل الاختصار [${cleanTrig}] ⚡`, 'success');
                }
              }}
              disabled={!shortcutTriggerInput.trim() || !shortcutReplacementInput.trim()}
              className="w-full py-2 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 disabled:opacity-50 text-white font-black text-xs rounded-xl shadow transition-all cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>حفظ وتفعيل الاختصار في الشات الآن ⚡</span>
            </button>

            <div className="pt-2 border-t border-slate-200 space-y-1.5">
              <span className="text-[10px] text-slate-600 font-bold block">
                ⚡ اقتراحات واختصارات جاهزة للإضافة السريعة بضغطة واحدة:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {DEFAULT_PRESET_SHORTCUTS.map((preset) => (
                  <button
                    key={preset.trigger}
                    type="button"
                    onClick={() => {
                      setShortcutTriggerInput(preset.trigger);
                      setShortcutReplacementInput(preset.replacement);
                      showToast(`تم نسخ الاقتراح [${preset.trigger}] للحقول 📝`, 'info');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-amber-50 border border-slate-300 hover:border-amber-400 text-[11px] text-black transition-colors flex items-center gap-1 cursor-pointer"
                    title={preset.label}
                  >
                    <span className="font-black text-amber-800">[{preset.trigger}]</span>
                    <span className="text-slate-500">➔</span>
                    <span className="truncate max-w-[130px] text-[10px] text-black">{preset.replacement}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                placeholder="بحث في الاختصارات أو الجمل البديلة..."
                value={shortcutSearchQuery}
                onChange={(e) => setShortcutSearchQuery(e.target.value)}
                className="w-full p-2 pr-7 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none"
              />
              <Search className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-2.5" />
            </div>
            {shortcutSearchQuery && (
              <button
                onClick={() => setShortcutSearchQuery('')}
                className="px-2 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 hover:text-black text-xs"
              >
                إلغاء
              </button>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-black font-bold px-1">
              <span>الاختصارات المسجلة والنشطة ({shortcuts.length}):</span>
              <span className="text-[10px] text-slate-600">تُستبدل تلقائياً في الشات العام والخاص</span>
            </div>

            {shortcuts.length === 0 ? (
              <div className="p-6 bg-white rounded-2xl border border-slate-200 text-center text-slate-600 space-y-2">
                <Sparkles className="w-8 h-8 text-amber-600 mx-auto opacity-60" />
                <p className="text-xs text-black font-bold">لا توجد اختصارات مضافة بعد.</p>
                <p className="text-[10px] text-slate-600">أضف اختصارات مخصصة من الحقول بالأعلى أو اضغط على الاقتراحات السريعة.</p>
              </div>
            ) : (
              shortcuts
                .filter((sc) => {
                  if (!shortcutSearchQuery.trim()) return true;
                  const q = shortcutSearchQuery.toLowerCase();
                  return sc.trigger.toLowerCase().includes(q) || sc.replacement.toLowerCase().includes(q);
                })
                .map((sc) => (
                  <div
                    key={sc.id}
                    className="p-3 bg-white rounded-xl border border-slate-200 hover:border-amber-400 transition-colors space-y-2 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-900 border border-amber-300 font-mono font-black text-xs shadow-2xs flex items-center gap-1">
                          <Zap className="w-3 h-3 fill-amber-500 text-amber-600" />
                          <span>{sc.trigger}</span>
                        </span>
                        <span className="text-amber-700 font-bold">➔</span>
                        <span className="text-black font-bold text-xs select-text">
                          {sc.replacement}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingShortcut(sc);
                            setEditTriggerInput(sc.trigger);
                            setEditReplacementInput(sc.replacement);
                          }}
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-amber-100 text-amber-800 border border-slate-200 text-xs transition-colors cursor-pointer"
                          title="تعديل هذا الاختصار"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            openConfirmDialog(
                              'حذف الاختصار',
                              `هل أنت متأكد من حذف الاختصار [${sc.trigger}]؟`,
                              () => {
                                if (onDeleteShortcut) {
                                  onDeleteShortcut(sc.id);
                                  showToast(`تم حذف الاختصار [${sc.trigger}]`, 'info');
                                }
                              }
                            );
                          }}
                          className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs transition-colors cursor-pointer"
                          title="حذف هذا الاختصار"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-slate-600 pt-1 border-t border-slate-200">
                      <span>بواسطة: {sc.createdBy || 'الإدارة'}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setTestShortcutText(sc.trigger);
                          setShortcutSubTab('tester');
                          showToast(`تم إرسال [${sc.trigger}] لمختبر التجربة 🧪`, 'info');
                        }}
                        className="text-amber-800 font-bold hover:underline cursor-pointer flex items-center gap-1"
                      >
                        <span>تجربة الاختصار ➔</span>
                      </button>
                    </div>
                  </div>
                ))
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-1">
            <div className="font-bold text-indigo-900 flex items-center gap-1.5">
              <Zap className="w-4 h-4 fill-indigo-500 text-indigo-600" />
              <span>مختبر التجربة الحية الفورية للاختصارات:</span>
            </div>
            <p className="text-[11px] text-slate-700 leading-relaxed">
              اكتب أي نص أو كلمة اختصار في الحقل أدناه (مثل: <strong className="text-amber-800">نورت</strong> أو <strong className="text-amber-800">ن</strong> أو <strong className="text-amber-800">يا هلا نورت المجلس</strong>) وشاهد كيف يستبدلها النظام تلقائياً وبدقة!
            </p>
          </div>

          <div className="p-3 bg-white rounded-2xl border border-slate-200 shadow-2xs space-y-3">
            <div className="space-y-1">
              <label className="text-[10px] font-bold text-black block">النص المكتوب (كما يكتبه العضو):</label>
              <input
                type="text"
                value={testShortcutText}
                onChange={(e) => setTestShortcutText(e.target.value)}
                placeholder="اكتب هنا لتجربة الاستبدال (مثال: نورت أو ن)..."
                className="w-full p-2.5 rounded-xl text-xs bg-white border border-indigo-300 text-black outline-none focus:border-indigo-600"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              <span className="text-[10px] text-slate-600 self-center">أمثلة سريعة للتجربة:</span>
              {['نورت', 'ن', 'سلام', 'برب', 'باك', 'يا هلا نورت الشات', 'ن تفضلوا'].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setTestShortcutText(ex)}
                  className="px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-[10px] text-black hover:border-amber-500 cursor-pointer"
                >
                  {ex}
                </button>
              ))}
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-indigo-200 space-y-1.5">
              <div className="text-[10px] font-bold text-indigo-900 flex items-center justify-between">
                <span>كيف ستظهر الرسالة في الشات بعد الإرسال:</span>
                <span className="text-[9px] bg-emerald-100 text-emerald-900 border border-emerald-300 px-2 py-0.5 rounded font-mono">
                  معاينة حية
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-white text-black font-bold text-xs border border-slate-200 select-text leading-relaxed">
                {expandClientShortcuts(testShortcutText, shortcuts) || <span className="text-slate-400 font-normal">اكتب نصاً للمعاينة...</span>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick Edit Shortcut Modal */}
      {editingShortcut && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingShortcut(null);
          }}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 backdrop-blur-xs text-right"
        >
          <div className="w-full max-w-sm bg-white rounded-2xl border-2 border-amber-400 p-4 text-black space-y-3 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <div className="font-bold text-sm text-black flex items-center gap-1.5">
                <Edit3 className="w-4 h-4 text-amber-700" />
                <span>تعديل الاختصار [{editingShortcut.trigger}]</span>
              </div>
              <button
                type="button"
                onClick={() => setEditingShortcut(null)}
                className="w-6 h-6 rounded-lg bg-red-600 hover:bg-red-700 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2">
              <div>
                <label className="text-[10px] font-bold text-black block mb-1">اسم / رمز الاختصار:</label>
                <input
                  type="text"
                  value={editTriggerInput}
                  onChange={(e) => setEditTriggerInput(e.target.value)}
                  className="w-full p-2 bg-white border border-slate-300 rounded-xl text-xs text-black font-bold outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-black block mb-1">الجملة البديلة الكاملة:</label>
                <textarea
                  value={editReplacementInput}
                  onChange={(e) => setEditReplacementInput(e.target.value)}
                  rows={3}
                  className="w-full p-2 bg-white border border-slate-300 rounded-xl text-xs text-black outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  if (!editTriggerInput.trim() || !editReplacementInput.trim()) {
                    showToast('يرجى ملء جميع الحقول', 'error');
                    return;
                  }
                  if (onUpdateShortcut) {
                    onUpdateShortcut(editingShortcut.id, editTriggerInput.trim(), editReplacementInput.trim());
                  } else if (onAddShortcut) {
                    onAddShortcut(editTriggerInput.trim(), editReplacementInput.trim());
                  }
                  setEditingShortcut(null);
                  showToast('تم حفظ تعديلات الاختصار بنجاح ⚡', 'success');
                }}
                className="flex-1 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl text-xs shadow cursor-pointer"
              >
                حفظ التعديل ✔️
              </button>
              <button
                type="button"
                onClick={() => setEditingShortcut(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 rounded-xl text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
