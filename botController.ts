/**
 * متحكم إدارة البوتات (botController.ts)
 * يدير صلاحيات الأدمن فقط، وأحداث Socket.IO الخاصة بإنشاء وتعديل وحذف البوتات والإعدادات والكلمات.
 */

import type { Server, Socket } from 'socket.io';
import type {
  BotEngineInstance,
  BotEngineUser,
  BotMonitorEventType,
  BotSettings,
  CreateBotPayload,
  UpdateBotPayload
} from './bot.ts';

export interface RegisterBotControllerOptions {
  io: Server;
  botEngine: BotEngineInstance;
  users: BotEngineUser[];
  findSocketUser?: (socketId: string) => BotEngineUser | undefined;
  logMonitorEvent?: (type: BotMonitorEventType, detail: string, actor: string, target?: string) => void;
  getRoleLevel?: (role: string) => number;
}

export interface BotControllerInstance {
  isBotAdminUser: (user: BotEngineUser | undefined | null) => boolean;
  attachSocketHandlers: (socket: Socket) => void;
  emitStateToAdmin: (socket: Socket) => void;
  broadcastStateToAdmins: () => void;
}

function getErrMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return fallback;
}

export function registerBotController({
  io,
  botEngine,
  users,
  findSocketUser,
  logMonitorEvent,
  getRoleLevel
}: RegisterBotControllerOptions): BotControllerInstance {
  const resolveSocketUser =
    typeof findSocketUser === 'function'
      ? findSocketUser
      : (socketId: string) => users.find((item) => item.id === socketId);

  function isBotAdminUser(user: BotEngineUser | undefined | null): boolean {
    if (!user) return false;
    const role = String(user.role || '').trim().toLowerCase();
    if (role === 'hassan' || role === 'admin') return true;
    if (typeof getRoleLevel === 'function') {
      return getRoleLevel(role) >= getRoleLevel('admin');
    }
    return false;
  }

  function broadcastStateToAdmins(): void {
    const state = botEngine.getPublicState();
    for (const [socketId, s] of io.sockets.sockets.entries()) {
      const u = resolveSocketUser(socketId);
      if (isBotAdminUser(u)) {
        s.emit('botsAdminStateUpdated', state);
      }
    }
  }

  botEngine.onStateChanged(() => {
    broadcastStateToAdmins();
  });

  function emitStateToAdmin(socket: Socket): void {
    const actor = resolveSocketUser(socket.id);
    if (isBotAdminUser(actor)) {
      socket.emit('botsAdminStateUpdated', botEngine.getPublicState());
    }
  }

  type BotAck = (res: { ok: boolean; error?: string; message?: string; [key: string]: unknown }) => void;

  function attachSocketHandlers(socket: Socket): void {
    function requireAdmin(ack?: BotAck): BotEngineUser | null {
      const actor = resolveSocketUser(socket.id);
      if (!isBotAdminUser(actor)) {
        const msg = 'قسم إدارة البوتات متاح للأدمن فقط.';
        socket.emit('botActionResult', { success: false, message: msg });
        if (typeof ack === 'function') ack({ ok: false, error: msg, message: msg });
        return null;
      }
      return actor ?? null;
    }

    socket.on('getBotsAdminState', () => {
      const actor = requireAdmin();
      if (!actor) return;
      socket.emit('botsAdminStateUpdated', botEngine.getPublicState());
    });

    socket.on('updateBotSettings', (partial: unknown, ack?: BotAck) => {
      const actor = requireAdmin(ack);
      if (!actor) return;
      try {
        botEngine.updateSettings((partial && typeof partial === 'object' ? partial : {}) as Partial<BotSettings>);
        if (logMonitorEvent) {
          logMonitorEvent('security', `تحديث إعدادات البوتات بواسطة ${actor.username}`, actor.username);
        }
        const message = 'تم حفظ إعدادات البوتات بنجاح 🤖';
        socket.emit('botActionResult', { success: true, message });
        if (typeof ack === 'function') ack({ ok: true, message });
      } catch (err) {
        const message = getErrMessage(err, 'تعذر تحديث الإعدادات.');
        socket.emit('botActionResult', { success: false, message });
        if (typeof ack === 'function') ack({ ok: false, error: message, message });
      }
    });

    socket.on('createBot', (payload: unknown, ack?: BotAck) => {
      const actor = requireAdmin(ack);
      if (!actor) return;
      try {
        const created = botEngine.createBot((payload && typeof payload === 'object' ? payload : {}) as CreateBotPayload);
        if (logMonitorEvent) {
          logMonitorEvent(
            'role',
            `إنشاء البوت [${created.username}] بواسطة ${actor.username}`,
            actor.username,
            created.username
          );
        }
        const message = `تم إنشاء البوت [${created.username}] وتشغيله بنجاح 🤖`;
        socket.emit('botActionResult', {
          success: true,
          action: 'create',
          message,
          bot: created
        });
        if (typeof ack === 'function') ack({ ok: true, action: 'create', message, bot: created });
      } catch (err) {
        const message = getErrMessage(err, 'تعذر إنشاء البوت.');
        socket.emit('botActionResult', {
          success: false,
          action: 'create',
          message
        });
        if (typeof ack === 'function') ack({ ok: false, action: 'create', error: message, message });
      }
    });

    socket.on('updateBot', (payload: unknown, ack?: BotAck) => {
      const actor = requireAdmin(ack);
      if (!actor) return;
      try {
        const obj = (payload && typeof payload === 'object' ? payload : {}) as { id?: unknown; data?: unknown };
        const id = typeof obj.id === 'string' ? obj.id : '';
        const data = (obj.data && typeof obj.data === 'object' ? obj.data : {}) as UpdateBotPayload;
        const updated = botEngine.updateBot(id, data);
        if (logMonitorEvent) {
          logMonitorEvent(
            'role',
            `تعديل البوت [${updated.username}] بواسطة ${actor.username}`,
            actor.username,
            updated.username
          );
        }
        const message = `تم تحديث البوت [${updated.username}] فوراً ✅`;
        socket.emit('botActionResult', {
          success: true,
          action: 'update',
          message,
          bot: updated
        });
        if (typeof ack === 'function') ack({ ok: true, action: 'update', message, bot: updated });
      } catch (err) {
        const message = getErrMessage(err, 'تعذر تعديل البوت.');
        socket.emit('botActionResult', {
          success: false,
          action: 'update',
          message
        });
        if (typeof ack === 'function') ack({ ok: false, action: 'update', error: message, message });
      }
    });

    socket.on('deleteBot', (payload: unknown, ack?: BotAck) => {
      const actor = requireAdmin(ack);
      if (!actor) return;
      try {
        const obj = (payload && typeof payload === 'object' ? payload : {}) as { id?: unknown };
        const id = typeof obj.id === 'string' ? obj.id : '';
        const removed = botEngine.deleteBot(id);
        if (logMonitorEvent) {
          logMonitorEvent(
            'role',
            `حذف البوت [${removed.username}] بواسطة ${actor.username}`,
            actor.username,
            removed.username
          );
        }
        const message = `تم حذف البوت [${removed.username}] نهائياً 🗑️`;
        socket.emit('botActionResult', {
          success: true,
          action: 'delete',
          message
        });
        if (typeof ack === 'function') ack({ ok: true, action: 'delete', message });
      } catch (err) {
        const message = getErrMessage(err, 'تعذر حذف البوت.');
        socket.emit('botActionResult', {
          success: false,
          action: 'delete',
          message
        });
        if (typeof ack === 'function') ack({ ok: false, action: 'delete', error: message, message });
      }
    });

    socket.on('toggleBotEnabled', (payload: unknown, ack?: BotAck) => {
      const actor = requireAdmin(ack);
      if (!actor) return;
      try {
        const obj = (payload && typeof payload === 'object' ? payload : {}) as { id?: unknown; enabled?: unknown };
        const id = typeof obj.id === 'string' ? obj.id : '';
        const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : undefined;
        const updated = botEngine.toggleBotEnabled(id, enabled);
        const message = updated.enabled ? `تم تشغيل البوت [${updated.username}] 🟢` : `تم إيقاف البوت [${updated.username}] ⚪`;
        socket.emit('botActionResult', {
          success: true,
          action: 'toggle',
          message
        });
        if (typeof ack === 'function') ack({ ok: true, action: 'toggle', message, enabled: updated.enabled });
      } catch (err) {
        const message = getErrMessage(err, 'تعذر تغيير حالة البوت.');
        socket.emit('botActionResult', {
          success: false,
          action: 'toggle',
          message
        });
        if (typeof ack === 'function') ack({ ok: false, action: 'toggle', error: message, message });
      }
    });

    socket.on('addBotReply', (payload: unknown, ack?: BotAck) => {
      const actor = requireAdmin(ack);
      if (!actor) return;
      try {
        const obj = (payload && typeof payload === 'object' ? payload : {}) as { keyword?: unknown; reply?: unknown };
        const item = botEngine.addBotReply(
          typeof obj.keyword === 'string' ? obj.keyword : '',
          typeof obj.reply === 'string' ? obj.reply : ''
        );
        const message = `تمت إضافة كلمة [${item.keyword}] للبوت ✅`;
        socket.emit('botActionResult', {
          success: true,
          action: 'addReply',
          message,
          item
        });
        if (typeof ack === 'function') ack({ ok: true, action: 'addReply', message, item });
      } catch (err) {
        const message = getErrMessage(err, 'تعذر إضافة الكلمة.');
        socket.emit('botActionResult', {
          success: false,
          action: 'addReply',
          message
        });
        if (typeof ack === 'function') ack({ ok: false, action: 'addReply', error: message, message });
      }
    });

    socket.on('updateBotReply', (payload: unknown, ack?: BotAck) => {
      const actor = requireAdmin(ack);
      if (!actor) return;
      try {
        const obj = (payload && typeof payload === 'object' ? payload : {}) as {
          id?: unknown;
          keyword?: unknown;
          reply?: unknown;
        };
        const item = botEngine.updateBotReply(
          typeof obj.id === 'string' ? obj.id : '',
          typeof obj.keyword === 'string' ? obj.keyword : '',
          typeof obj.reply === 'string' ? obj.reply : ''
        );
        const message = `تم تعديل رد كلمة [${item.keyword}] ✅`;
        socket.emit('botActionResult', {
          success: true,
          action: 'updateReply',
          message,
          item
        });
        if (typeof ack === 'function') ack({ ok: true, action: 'updateReply', message, item });
      } catch (err) {
        const message = getErrMessage(err, 'تعذر تعديل الكلمة.');
        socket.emit('botActionResult', {
          success: false,
          action: 'updateReply',
          message
        });
        if (typeof ack === 'function') ack({ ok: false, action: 'updateReply', error: message, message });
      }
    });

    socket.on('deleteBotReply', (payload: unknown, ack?: BotAck) => {
      const actor = requireAdmin(ack);
      if (!actor) return;
      try {
        const obj = (payload && typeof payload === 'object' ? payload : {}) as { id?: unknown };
        const removed = botEngine.deleteBotReply(typeof obj.id === 'string' ? obj.id : '');
        const message = `تم حذف كلمة [${removed.keyword}] 🗑️`;
        socket.emit('botActionResult', {
          success: true,
          action: 'deleteReply',
          message
        });
        if (typeof ack === 'function') ack({ ok: true, action: 'deleteReply', message });
      } catch (err) {
        const message = getErrMessage(err, 'تعذر حذف الكلمة.');
        socket.emit('botActionResult', {
          success: false,
          action: 'deleteReply',
          message
        });
        if (typeof ack === 'function') ack({ ok: false, action: 'deleteReply', error: message, message });
      }
    });
  }

  return {
    isBotAdminUser,
    attachSocketHandlers,
    emitStateToAdmin,
    broadcastStateToAdmins
  };
}
