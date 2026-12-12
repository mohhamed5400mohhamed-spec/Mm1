export interface LiveRoomSettingsValues {
  pinnedTopic?: string;
  isChatLocked?: boolean;
  slowModeSeconds?: number;
  isVoiceLocked?: boolean;
  showDeletedNotice?: boolean;
  welcomeMessage?: string;
  welcomeEnabled?: boolean;
}

export interface UnifiedRoomFormState {
  name: string;
  desc: string;
  password: string;
  clearPassword: boolean;
  bannerUrl: string;
  voiceLimit: number;
  micMaxDurationSeconds: number;
  maxMembers: number;
  pinnedTopic: string;
  isChatLocked: boolean;
  slowModeSeconds: number;
  isVoiceLocked: boolean;
  showDeletedNotice: boolean;
  welcomeMessage: string;
  welcomeEnabled: boolean;
}

export interface UnifiedRoomCreatePayload {
  name: string;
  desc: string;
  password?: string;
  bannerUrl?: string;
  voiceLimit: number;
  micMaxDurationSeconds?: number;
  maxMembers?: number;
}

export interface UnifiedRoomUpdatePayload {
  roomId: string;
  bannerUrl?: string;
  name?: string;
  desc?: string;
  voiceLimit?: number;
  micMaxDurationSeconds?: number;
  maxMembers?: number;
  isPasswordProtected?: boolean;
  password?: string;
  pinnedTopic?: string;
  isChatLocked?: boolean;
  slowModeSeconds?: number;
  isVoiceLocked?: boolean;
  showDeletedNotice?: boolean;
  welcomeMessage?: string;
  welcomeEnabled?: boolean;
}

export function clampVoiceLimit(value: number | undefined): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1) return 5;
  return Math.max(1, Math.min(5, Math.round(num)));
}

export function clampMaxMembers(value: number | string | undefined): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1) return 0;
  return Math.max(1, Math.min(5000, Math.round(num)));
}

export function buildCreateRoomPayload(form: UnifiedRoomFormState): UnifiedRoomCreatePayload | null {
  const trimmedName = (form.name || '').trim();
  if (!trimmedName) return null;
  const trimmedPass = (form.password || '').trim();
  const trimmedBanner = (form.bannerUrl || '').trim();
  const micDuration = Number(form.micMaxDurationSeconds || 0);
  const maxMembers = clampMaxMembers(form.maxMembers);
  return {
    name: trimmedName,
    desc: (form.desc || '').trim(),
    password: trimmedPass || undefined,
    bannerUrl: trimmedBanner || undefined,
    voiceLimit: clampVoiceLimit(form.voiceLimit),
    micMaxDurationSeconds: micDuration > 0 ? micDuration : 0,
    maxMembers
  };
}

export interface BuildUpdateRoomPayloadOptions {
  roomId: string;
  fallbackName?: string;
  form: UnifiedRoomFormState;
  canManageRoomSettings: boolean;
  canEditRoomBanner: boolean;
  includeLiveControls?: boolean;
  canLockChat?: boolean;
  canLockVoice?: boolean;
  canSetSlowMode?: boolean;
}

export function buildUpdateRoomPayload(opts: BuildUpdateRoomPayloadOptions): UnifiedRoomUpdatePayload {
  const {
    roomId,
    fallbackName,
    form,
    canManageRoomSettings,
    canEditRoomBanner,
    includeLiveControls = false,
    canLockChat = false,
    canLockVoice = false,
    canSetSlowMode = false
  } = opts;

  const payload: UnifiedRoomUpdatePayload = {
    roomId
  };

  if (canEditRoomBanner || canManageRoomSettings) {
    payload.bannerUrl = (form.bannerUrl || '').trim();
  }

  if (canManageRoomSettings) {
    payload.name = (form.name || '').trim() || (fallbackName || roomId);
    payload.desc = form.desc || '';
    payload.voiceLimit = clampVoiceLimit(form.voiceLimit);
    payload.micMaxDurationSeconds = Number(form.micMaxDurationSeconds || 0) || 0;
    payload.maxMembers = clampMaxMembers(form.maxMembers);

    const trimmedPass = (form.password || '').trim();
    if (form.clearPassword) {
      payload.isPasswordProtected = false;
      payload.password = '';
    } else if (trimmedPass) {
      payload.isPasswordProtected = true;
      payload.password = trimmedPass;
    }

    if (includeLiveControls) {
      payload.pinnedTopic = form.pinnedTopic || '';
      payload.isChatLocked = Boolean(form.isChatLocked);
      payload.slowModeSeconds = Number(form.slowModeSeconds || 0) || 0;
      payload.isVoiceLocked = Boolean(form.isVoiceLocked);
      payload.showDeletedNotice = Boolean(form.showDeletedNotice);
      payload.welcomeMessage = form.welcomeMessage || '';
      payload.welcomeEnabled = Boolean(form.welcomeEnabled);
    }
  } else if (includeLiveControls) {
    if (canLockChat) payload.isChatLocked = Boolean(form.isChatLocked);
    if (canLockVoice) payload.isVoiceLocked = Boolean(form.isVoiceLocked);
    if (canSetSlowMode) payload.slowModeSeconds = Number(form.slowModeSeconds || 0) || 0;
  }

  return payload;
}
