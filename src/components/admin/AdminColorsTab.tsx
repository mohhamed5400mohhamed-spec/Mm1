import React, { useState, useEffect, useRef } from 'react';
import { Palette } from 'lucide-react';
import {
  CustomThemeColors,
  CustomThemePreset,
  DEFAULT_CUSTOM_THEME_COLORS,
  getBuiltInThemeColors,
  BUILT_IN_THEMES_FOR_EDITING,
  THEME_STYLES
} from '../../constants/themeStyles';
import { MemberChatMediaSizeCard } from './MemberChatMediaSizeCard';

export interface AdminColorsTabProps {
  customThemes?: CustomThemePreset[];
  onSaveCustomTheme?: (preset: { id?: string; name: string; colors: CustomThemeColors; applyNow?: boolean }) => void;
  onDeleteCustomTheme?: (themeId: string) => void;
  onApplyGlobalAppearance?: (themeId: string, fontId?: string, wallpaperId?: string, bubbleStyle?: string) => void;
  chatFontWeight?: 'thin' | 'normal' | 'default' | 'bold' | 'black';
  onChangeFontWeight?: (weight: 'thin' | 'normal' | 'default' | 'bold' | 'black') => void;
  memberBannerScale?: number;
  memberAvatarScale?: number;
  onChangeMemberMediaScale?: (next: { memberBannerScale?: number; memberAvatarScale?: number }) => void;
  initialThemeToEdit?: string;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const AdminColorsTab: React.FC<AdminColorsTabProps> = ({
  customThemes = [],
  onSaveCustomTheme,
  onDeleteCustomTheme,
  onApplyGlobalAppearance,
  chatFontWeight = 'default',
  onChangeFontWeight,
  memberBannerScale = 100,
  memberAvatarScale = 100,
  onChangeMemberMediaScale,
  initialThemeToEdit,
  showToast
}) => {
  const computeEditDefaults = (themeId?: string) => {
    if (!themeId) {
      return {
        customThemeName: '',
        editingCustomThemeId: undefined as string | undefined,
        customColorsForm: { ...DEFAULT_CUSTOM_THEME_COLORS },
        selectedBuiltInThemeToEdit: 'pearl-gray-calm',
        themeEditMode: 'create' as const
      };
    }
    const meta = BUILT_IN_THEMES_FOR_EDITING.find((t) => t.id === themeId);
    return {
      customThemeName: meta ? `${meta.name} (نسخة معدلة)` : `ثيم ${themeId} معدل`,
      editingCustomThemeId: themeId,
      customColorsForm: getBuiltInThemeColors(themeId),
      selectedBuiltInThemeToEdit: themeId,
      themeEditMode: 'editBuiltIn' as const
    };
  };

  const [editorState, setEditorState] = useState<{
    syncProp: string | undefined;
    customThemeName: string;
    editingCustomThemeId: string | undefined;
    customColorsForm: CustomThemeColors;
    selectedBuiltInThemeToEdit: string;
    themeEditMode: 'create' | 'editBuiltIn' | 'editCustom';
  }>(() => ({
    syncProp: initialThemeToEdit,
    ...computeEditDefaults(initialThemeToEdit)
  }));

  const currentEditor =
    editorState.syncProp === initialThemeToEdit || !initialThemeToEdit
      ? editorState
      : { syncProp: initialThemeToEdit, ...computeEditDefaults(initialThemeToEdit) };

  const customThemeName = currentEditor.customThemeName;
  const editingCustomThemeId = currentEditor.editingCustomThemeId;
  const customColorsForm = currentEditor.customColorsForm;
  const selectedBuiltInThemeToEdit = currentEditor.selectedBuiltInThemeToEdit;
  const themeEditMode = currentEditor.themeEditMode;

  const setEditorField = (
    updater: (prev: typeof currentEditor) => Partial<typeof currentEditor>
  ) => {
    setEditorState((prev) => {
      const resolved =
        prev.syncProp === initialThemeToEdit || !initialThemeToEdit
          ? prev
          : { syncProp: initialThemeToEdit, ...computeEditDefaults(initialThemeToEdit) };
      return { ...resolved, ...updater(resolved), syncProp: initialThemeToEdit };
    });
  };

  const setCustomThemeName = (val: string) => setEditorField(() => ({ customThemeName: val }));
  const setEditingCustomThemeId = (val: string | undefined) => setEditorField(() => ({ editingCustomThemeId: val }));
  const setCustomColorsForm = (val: React.SetStateAction<CustomThemeColors>) =>
    setEditorField((prev) => ({
      customColorsForm: typeof val === 'function' ? val(prev.customColorsForm) : val
    }));
  const setSelectedBuiltInThemeToEdit = (val: string) =>
    setEditorField(() => ({ selectedBuiltInThemeToEdit: val }));
  const setThemeEditMode = (val: 'create' | 'editBuiltIn' | 'editCustom') =>
    setEditorField(() => ({ themeEditMode: val }));

  const handleLoadBuiltInThemeForEditing = (themeId: string) => {
    const meta = BUILT_IN_THEMES_FOR_EDITING.find((t) => t.id === themeId);
    const colors = getBuiltInThemeColors(themeId);
    setEditorField(() => ({
      customColorsForm: colors,
      editingCustomThemeId: themeId,
      customThemeName: meta ? `${meta.name} (نسخة معدلة)` : `ثيم ${themeId} معدل`,
      themeEditMode: 'editBuiltIn',
      selectedBuiltInThemeToEdit: themeId
    }));
    showToast(`تم استدعاء ألوان ثيم [${meta?.name || themeId}] في لوحة التعديل بنجاح! 🎨`, 'success');
  };

  const showToastRef = useRef(showToast);
  useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);

  useEffect(() => {
    if (!initialThemeToEdit) return;
    const meta = BUILT_IN_THEMES_FOR_EDITING.find((t) => t.id === initialThemeToEdit);
    showToastRef.current(`تم استدعاء ألوان ثيم [${meta?.name || initialThemeToEdit}] في لوحة التعديل بنجاح! 🎨`, 'success');
  }, [initialThemeToEdit]);

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs bg-white text-black">
      <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 shadow-sm space-y-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-amber-700" />
            <h3 className="font-black text-sm text-black">استوديو الألوان وتصميم القوالب المخصصة 🎨</h3>
          </div>
          <button
            type="button"
            onClick={() => {
              setCustomColorsForm({ ...DEFAULT_CUSTOM_THEME_COLORS });
              setEditingCustomThemeId(undefined);
              setCustomThemeName('');
            }}
            className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-black border border-slate-300 text-[11px] font-bold cursor-pointer"
          >
            إعادة الافتراضي ↺
          </button>
        </div>
        <p className="text-[11px] text-slate-700 leading-relaxed">
          نسّق ألوان الخطوط وخلفيات الخطوط والأزرار والقوائم بحرية، ثم احفظ التنسيق كقالب ليُضاف مباشرة إلى قائمة الاستايل والثيمات.
          <span className="block text-amber-800 font-bold mt-0.5">
            ملاحظة: لون اسم العضو ولون خط رسائله يبقيان باللون الأسود الافتراضي (#000000) تلقائياً ما لم يقم العضو بتغييرهما بنفسه.
          </span>
        </p>
      </div>

      {/* قسم استدعاء وتعديل ألوان الثيمات السابقة والمثبتة */}
      <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200 shadow-sm space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-amber-700" />
            <h4 className="font-black text-xs sm:text-sm text-black flex items-center gap-1.5">
              <span>تعديل وتحرير ألوان الثيمات السابقة</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] bg-amber-100 text-amber-900 border border-amber-300 font-bold">
                متاح بالكامل ✨
              </span>
            </h4>
          </div>
          {themeEditMode === 'editBuiltIn' && editingCustomThemeId && (
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 font-bold truncate max-w-[150px]">
                قيد التعديل: {BUILT_IN_THEMES_FOR_EDITING.find((b) => b.id === editingCustomThemeId)?.name || editingCustomThemeId} ✏️
              </span>
              <button
                type="button"
                onClick={() => {
                  setCustomColorsForm(getBuiltInThemeColors(editingCustomThemeId));
                  showToast('تمت إعادة تحميل ألوان الثيم الأصلية ↺', 'info');
                }}
                className="px-2 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-300 text-[10px] font-bold text-black cursor-pointer"
                title="إعادة ضبط ألوان هذا الثيم للأصل"
              >
                الأصل ↺
              </button>
            </div>
          )}
        </div>

        <p className="text-[11px] text-slate-700 leading-relaxed">
          اختر أي ثيم من الثيمات السابقة في الشات لتفكيك ألوانه بالكامل واستدعائها إلى لوحة التحكم، مما يتيح لك تعديل ألوان الخطوط، الهيدر، الفوتر، حقول الكتابة، وخلفيات الفقاعات بحرية تامة:
        </p>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-0.5">
          <select
            value={selectedBuiltInThemeToEdit}
            onChange={(e) => setSelectedBuiltInThemeToEdit(e.target.value)}
            className="flex-1 px-3 py-2 rounded-xl bg-white border border-indigo-300 text-xs text-black font-bold outline-none focus:border-amber-500 cursor-pointer shadow-xs"
          >
            {BUILT_IN_THEMES_FOR_EDITING.map((bt) => (
              <option key={bt.id} value={bt.id} className="bg-white text-black py-1">
                {bt.name} ({bt.category === 'light' ? 'ثيمات فاتحة ✨' : bt.category === 'calm' ? 'هادئ مريح' : bt.category === 'gold' ? 'ذهبي ملكي' : bt.category === 'nature' ? 'طبيعي' : 'رسمي'})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => handleLoadBuiltInThemeForEditing(selectedBuiltInThemeToEdit)}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-xs cursor-pointer shadow-md flex items-center justify-center gap-1.5 transition-all shrink-0 active:scale-95"
          >
            <Palette className="w-3.5 h-3.5 text-slate-950" />
            <span>تحميل ألوان هذا الثيم للتعديل 🎨</span>
          </button>
        </div>

        <div className="pt-1">
          <div className="text-[10px] text-slate-600 font-bold mb-1.5 flex items-center gap-1">
            <span>ثيمات سريعة بنقرة واحدة لتحميلها وتعديلها:</span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {BUILT_IN_THEMES_FOR_EDITING.slice(0, 9).map((th) => {
              const isCurrent = editingCustomThemeId === th.id;
              return (
                <button
                  key={th.id}
                  type="button"
                  onClick={() => handleLoadBuiltInThemeForEditing(th.id)}
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border flex items-center gap-1.5 transition-all cursor-pointer ${
                    isCurrent
                      ? 'bg-amber-400 text-black border-amber-500 shadow-sm ring-1 ring-amber-400'
                      : 'bg-white hover:bg-slate-100 text-black border-slate-300'
                  }`}
                >
                  <span className="flex items-center gap-0.5">
                    {th.previewColors.slice(0, 3).map((col, ci) => (
                      <span
                        key={ci}
                        className="w-2 h-2 rounded-full inline-block border border-slate-300"
                        style={{ backgroundColor: col }}
                      />
                    ))}
                  </span>
                  <span>{th.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Live Mini-Preview */}
      <div
        className="rounded-2xl overflow-hidden border shadow-xl transition-all"
        style={{
          backgroundColor: customColorsForm.appBg,
          borderColor: customColorsForm.headerBorder
        }}
      >
        <div
          className="px-3 py-2 flex items-center justify-between border-b text-xs font-black"
          style={{
            backgroundColor: customColorsForm.headerBg,
            color: customColorsForm.headerText,
            borderColor: customColorsForm.headerBorder
          }}
        >
          <span>معاينة حية للقالب 🦅</span>
          <span
            className="px-2 py-0.5 rounded text-[10px]"
            style={{
              backgroundColor: customColorsForm.primaryBtnBg,
              color: customColorsForm.primaryBtnText
            }}
          >
            زر رئيسي
          </span>
        </div>
        <div
          className="px-3 py-1 text-[10px] font-bold border-b"
          style={{
            backgroundColor: customColorsForm.subHeaderBg,
            color: customColorsForm.subHeaderText,
            borderColor: customColorsForm.headerBorder
          }}
        >
          الشريط الفرعي • <span style={{ color: customColorsForm.accentText }}>لون العناوين والشارات</span>
        </div>
        <div
          className="p-3 space-y-2"
          style={{
            backgroundColor: customColorsForm.chatBg,
            color: customColorsForm.appText
          }}
        >
          <div
            className="p-2.5 rounded-xl border shadow-xs"
            style={{
              backgroundColor: customColorsForm.bubbleBg,
              borderColor: customColorsForm.bubbleBorder
            }}
          >
            <div className="font-bold text-[11px]" style={{ color: '#000000' }}>
              اسم العضو (الافتراضي أسود)
            </div>
            <div className="text-xs mt-0.5" style={{ color: '#000000' }}>
              مرحباً بكم! هذا نص رسالة العضو باللون الأسود الافتراضي فوق خلفية الفقاعة المختارة.
            </div>
          </div>
          <div className="text-[11px] font-semibold" style={{ color: customColorsForm.appText }}>
            نموذج للنص العام في التطبيق
          </div>
        </div>
        <div
          className="p-2 flex items-center gap-2 border-t"
          style={{
            backgroundColor: customColorsForm.inputBarBg,
            borderColor: customColorsForm.headerBorder
          }}
        >
          <div
            className="flex-1 px-2.5 py-1.5 rounded-lg border text-[11px]"
            style={{
              backgroundColor: customColorsForm.fieldBg,
              color: customColorsForm.fieldText,
              borderColor: customColorsForm.fieldBorder
            }}
          >
            حقل كتابة الرسالة...
          </div>
          <button
            type="button"
            className="px-3 py-1.5 rounded-lg font-black text-[11px]"
            style={{
              backgroundColor: customColorsForm.primaryBtnBg,
              color: customColorsForm.primaryBtnText
            }}
          >
            إرسال
          </button>
        </div>
      </div>

      {/* Global Font Weight / Boldness Control */}
      <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="font-black text-xs text-black">بروز وسماكة الخطوط في الشات كامل 🖋️</h4>
          <span className="text-[10px] text-slate-600">نحيف / عادي / بارز</span>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
          {[
            { id: 'thin', label: 'نحيف' },
            { id: 'normal', label: 'متوسط' },
            { id: 'default', label: 'افتراضي' },
            { id: 'bold', label: 'بارز' },
            { id: 'black', label: 'بارز جداً' }
          ].map((wt) => (
            <button
              key={wt.id}
              type="button"
              onClick={() => {
                const val = wt.id as 'thin' | 'normal' | 'default' | 'bold' | 'black';
                onChangeFontWeight?.(val);
                showToast(`تم تعميم سماكة الخط: ${wt.label} على الشات كامل 🖋️`, 'success');
              }}
              className={`py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                chatFontWeight === wt.id
                  ? 'bg-amber-500 text-black border-amber-600 shadow-sm'
                  : 'bg-white text-black border-slate-300 hover:bg-slate-100'
              }`}
            >
              {wt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Member Banner & Avatar Size Control Across Room, PM, and Wall */}
      <MemberChatMediaSizeCard
        memberBannerScale={memberBannerScale}
        memberAvatarScale={memberAvatarScale}
        onChangeMemberMediaScale={onChangeMemberMediaScale}
        showToast={showToast}
      />

      {/* Color Pickers Grid */}
      {[
        {
          title: '1. ألوان الخطوط والنصوص ✍️',
          items: [
            { key: 'appText', label: 'لون الخط العام' },
            { key: 'headerText', label: 'لون خط الهيدر العلوي' },
            { key: 'subHeaderText', label: 'لون خط الشريط الفرعي' },
            { key: 'bottomBarText', label: 'لون خط الفوتر السفلي' },
            { key: 'accentText', label: 'لون العناوين والشارات' },
            { key: 'fieldText', label: 'لون خط حقول الكتابة' }
          ]
        },
        {
          title: '2. خلفيات الخطوط والفقاعات والشات 🖼️',
          items: [
            { key: 'bubbleBg', label: 'خلفية فقاعات/خطوط الرسائل' },
            { key: 'chatBg', label: 'خلفية ساحة الدردشة' },
            { key: 'appBg', label: 'خلفية التطبيق العامة' },
            { key: 'headerBg', label: 'خلفية الهيدر العلوي' },
            { key: 'subHeaderBg', label: 'خلفية الشريط الفرعي' },
            { key: 'bottomBarBg', label: 'خلفية الفوتر السفلي' },
            { key: 'inputBarBg', label: 'خلفية شريط الإدخال' },
            { key: 'fieldBg', label: 'خلفية حقول الكتابة' },
            { key: 'drawerBg', label: 'خلفية القوائم الجانبية' },
            { key: 'cardBg', label: 'خلفية البطاقات والنوافذ' }
          ]
        },
        {
          title: '3. ألوان الأزرار والحدود 🔘',
          items: [
            { key: 'primaryBtnBg', label: 'خلفية الأزرار الرئيسية' },
            { key: 'primaryBtnText', label: 'لون نص الأزرار الرئيسية' },
            { key: 'headerBorder', label: 'لون حدود الهيدر والأشرطة' },
            { key: 'bubbleBorder', label: 'لون حدود فقاعات الرسائل' },
            { key: 'fieldBorder', label: 'لون حدود حقول الكتابة' },
            { key: 'cardBorder', label: 'لون حدود البطاقات' }
          ]
        }
      ].map((group) => (
        <div key={group.title} className="p-3 rounded-2xl bg-white border border-slate-200 space-y-2.5 shadow-xs">
          <h4 className="font-black text-xs text-black">{group.title}</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {group.items.map((item) => {
              const k = item.key as keyof CustomThemeColors;
              const val = customColorsForm[k];
              return (
                <div key={item.key} className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[11px] font-bold text-black truncate">{item.label}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="text"
                      value={val}
                      onChange={(e) => setCustomColorsForm((prev) => ({ ...prev, [k]: e.target.value }))}
                      className="w-16 px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-mono text-black text-center outline-none"
                      dir="ltr"
                    />
                    <input
                      type="color"
                      value={val.startsWith('#') && (val.length === 7 || val.length === 4) ? val : '#000000'}
                      onChange={(e) => setCustomColorsForm((prev) => ({ ...prev, [k]: e.target.value }))}
                      className="w-7 h-7 rounded cursor-pointer border border-slate-300 bg-white p-0"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {/* Save Template Box */}
      <div className="p-3.5 rounded-2xl bg-white border border-emerald-300 space-y-3 shadow-xs">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h4 className="font-black text-xs text-emerald-800 flex items-center gap-1.5">
            <span>
              {themeEditMode === 'editBuiltIn' && editingCustomThemeId
                ? `تحديث ألوان الثيم [${customThemeName}] ✏️`
                : editingCustomThemeId
                ? 'تحديث القالب المخصص ✏️'
                : 'حفظ القالب وإضافته إلى قائمة الثيمات 💾'}
            </span>
          </h4>
          {themeEditMode === 'editBuiltIn' && editingCustomThemeId && (
            <span className="text-[10px] text-amber-900 font-bold bg-amber-100 px-2 py-0.5 rounded-md border border-amber-300">
              تعديل على ثيم سابق ({editingCustomThemeId})
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={customThemeName}
            onChange={(e) => setCustomThemeName(e.target.value)}
            placeholder="اكتب اسم القالب أو اسم الثيم المعدل..."
            className="flex-1 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs text-black outline-none focus:border-amber-500 font-bold"
          />

          {themeEditMode === 'editBuiltIn' && editingCustomThemeId && (
            <button
              type="button"
              onClick={() => {
                if (!customThemeName.trim()) {
                  showToast('يرجى كتابة اسم للقالب قبل الحفظ', 'error');
                  return;
                }
                onSaveCustomTheme?.({
                  id: editingCustomThemeId,
                  name: customThemeName.trim(),
                  colors: customColorsForm,
                  applyNow: false
                });
                showToast(`تم حفظ وتحديث ألوان ثيم [${customThemeName}] بنجاح! 🎨`, 'success');
              }}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs cursor-pointer shadow-sm transition-all shrink-0"
              title="حفظ الألوان الجديدة لنفس هذا الثيم السابق بحيث يعمل بالألوان الجديدة"
            >
              حفظ كتحديث للثيم الأصلي نفسه 💾
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (!customThemeName.trim()) {
                showToast('يرجى كتابة اسم للقالب قبل الحفظ', 'error');
                return;
              }
              onSaveCustomTheme?.({
                id: themeEditMode === 'editBuiltIn' ? `custom-theme-${Date.now()}` : editingCustomThemeId,
                name: themeEditMode === 'editBuiltIn' && !customThemeName.includes('معدل') ? `${customThemeName.trim()} (نسخة معدلة)` : customThemeName.trim(),
                colors: customColorsForm,
                applyNow: false
              });
              setEditingCustomThemeId(undefined);
              setThemeEditMode('create');
              setCustomThemeName('');
            }}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 font-bold text-xs cursor-pointer shadow-sm transition-all shrink-0"
          >
            {themeEditMode === 'editBuiltIn' ? 'حفظ كقالب جديد منفصل 📋' : 'حفظ في القائمة فقط'}
          </button>

          <button
            type="button"
            onClick={() => {
              if (!customThemeName.trim()) {
                showToast('يرجى كتابة اسم للقالب قبل الحفظ', 'error');
                return;
              }
              onSaveCustomTheme?.({
                id: editingCustomThemeId || `custom-theme-${Date.now()}`,
                name: customThemeName.trim(),
                colors: customColorsForm,
                applyNow: true
              });
              setEditingCustomThemeId(undefined);
              setThemeEditMode('create');
              setCustomThemeName('');
            }}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-xs cursor-pointer shadow-md transition-all shrink-0"
          >
            حفظ وتعميم على الشات فوراً 🚀
          </button>
        </div>
      </div>

      {/* Saved Custom Themes List */}
      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
        <h4 className="font-black text-xs text-black">
          القوالب المخصصة والثيمات المعدلة المحفوظة ({customThemes?.length || 0}) ✨
        </h4>
        {(!customThemes || customThemes.length === 0) ? (
          <div className="text-[11px] text-slate-600 py-3 text-center">
            لا توجد قوالب مخصصة محفوظة بعد. قم بتعديل أي ثيم سابق أو إنشاء ألوان جديدة أعلاه واضغط حفظ.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {customThemes.map((ct) => {
              const isBuiltInOverride = Boolean(THEME_STYLES[ct.id]);
              return (
                <div
                  key={ct.id}
                  className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2 shadow-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-black text-xs text-black truncate">{ct.name} 🎨</span>
                      {isBuiltInOverride && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 font-bold border border-amber-300">
                          ثيم سابق معدل 💎
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 mt-1">
                      {[ct.colors.headerBg, ct.colors.chatBg, ct.colors.bubbleBg, ct.colors.primaryBtnBg].map((cHex, i) => (
                        <span
                          key={i}
                          className="w-3.5 h-3.5 rounded-full border border-slate-300"
                          style={{ backgroundColor: cHex }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onApplyGlobalAppearance?.(ct.id)}
                      className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] cursor-pointer"
                    >
                      تطبيق
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCustomThemeId(ct.id);
                        setCustomThemeName(ct.name);
                        setCustomColorsForm({ ...DEFAULT_CUSTOM_THEME_COLORS, ...ct.colors });
                        setThemeEditMode(isBuiltInOverride ? 'editBuiltIn' : 'editCustom');
                      }}
                      className="px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-[10px] cursor-pointer"
                    >
                      تعديل
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteCustomTheme?.(ct.id);
                        if (isBuiltInOverride) {
                          showToast(`تمت استعادة الألوان الأصلية لثيم [${ct.name}] ↺`, 'info');
                        }
                      }}
                      className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[10px] cursor-pointer"
                      title={isBuiltInOverride ? 'استعادة الألوان الأصلية الافتراضية لهذا الثيم' : 'حذف القالب المخصص'}
                    >
                      {isBuiltInOverride ? 'استعادة الأصل ↺' : 'حذف'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
