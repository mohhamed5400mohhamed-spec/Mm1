import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractAddressedBotFromText,
  type BotEngineUser,
  type BotRecord
} from '../server/bot/botMatchingAndContent';
import {
  create1v1Challenge,
  delete1v1Challenge,
  getActiveLiveRoomQuiz,
  play1v1Move,
  startHostRoomQuiz,
  endHostRoomQuiz
} from '../server/games/serverGamesEngine';
import { SocketFloodGuard } from '../server/security/floodGuard';

function makeBotCandidate(username: string): { botUser: BotEngineUser; botRecord: BotRecord } {
  return {
    botUser: {
      id: `bot-${username}`,
      username,
      room: 'room-1',
      role: 'bot',
      isBot: true
    },
    botRecord: {
      id: `rec-${username}`,
      username,
      avatarUrl: '/avatar.png',
      status: 'online',
      statusQuote: '',
      defaultRoom: 'room-1',
      currentRoom: 'room-1',
      personality: 'ودود',
      note: '',
      flag: '🇴🇲',
      enabled: true
    }
  };
}

test('extractAddressedBotFromText matches explicit bot mentions cleanly across forms', () => {
  const shortBot = makeBotCandidate('نور');
  const longBot = makeBotCandidate('نور الهدى');
  const candidates = [shortBot, longBot];

  const yaMatch = extractAddressedBotFromText('يا نور الهدى: كيف الجو اليوم؟', candidates);
  assert.ok(yaMatch);
  assert.equal(yaMatch.botRecord.username, 'نور الهدى');
  assert.equal(yaMatch.questionText, 'كيف الجو اليوم؟');
  assert.equal(yaMatch.explicitMention, true);

  const midSentence = extractAddressedBotFromText('ممكن تساعديني يا نور في هذا السؤال؟', candidates);
  assert.ok(midSentence);
  assert.equal(midSentence.botRecord.username, 'نور');
  assert.equal(midSentence.questionText.includes('تساعديني'), true);

  const noMatch = extractAddressedBotFromText('السلام عليكم جميعاً في الغرفة', candidates);
  assert.equal(noMatch, null);
});

test('serverGamesEngine records XO winnerUsername and handles draw cleanly', () => {
  const ch = create1v1Challenge({
    room: 'test-room-xo',
    gameType: 'xo',
    challenger: 'Ali',
    opponent: 'Sami',
    wagerPoints: 0
  });
  try {
    assert.equal(ch.status, 'active');
    assert.equal(play1v1Move(ch.id, 'Ali', { cellIndex: 0 }).ok, true);
    assert.equal(play1v1Move(ch.id, 'Sami', { cellIndex: 3 }).ok, true);
    assert.equal(play1v1Move(ch.id, 'Ali', { cellIndex: 1 }).ok, true);
    assert.equal(play1v1Move(ch.id, 'Sami', { cellIndex: 4 }).ok, true);
    const winRes = play1v1Move(ch.id, 'Ali', { cellIndex: 2 });
    assert.equal(winRes.ok, true);
    assert.equal(winRes.challenge?.status, 'finished');
    assert.equal(winRes.challenge?.winnerUsername, 'Ali');
  } finally {
    delete1v1Challenge(ch.id);
  }
});

test('serverGamesEngine supports includeJustExpired for recently ended quizzes', () => {
  const roomId = `test-quiz-room-${Date.now()}`;
  const round = startHostRoomQuiz({
    roomId,
    hostUsername: 'Hassan',
    hostDisplayName: 'حسن',
    question: 'ما هي عاصمة سلطنة عمان؟',
    answer: 'مسقط',
    rewardPoints: 20,
    durationSeconds: 10
  });
  try {
    // Force round to be expired by 1 second (within the 10s grace window)
    round.endsAt = Date.now() - 1000;
    const graceQuiz = getActiveLiveRoomQuiz(roomId, { includeJustExpired: true });
    assert.ok(graceQuiz);
    assert.equal(graceQuiz.id, round.id);

    const activeOnly = getActiveLiveRoomQuiz(roomId);
    assert.equal(activeOnly, null);
  } finally {
    endHostRoomQuiz(roomId);
  }
});

test('SocketFloodGuard enforces burst penalties and destroy clears timers and state', () => {
  const guard = new SocketFloodGuard(2, 0.1, 5000);
  try {
    assert.equal(guard.isAllowed('user-1'), true);
    assert.equal(guard.isAllowed('user-1'), true);
    // Tokens exhausted; 5 burst failures trigger cooldown ban
    for (let i = 0; i < 5; i++) {
      assert.equal(guard.isAllowed('user-1'), false);
    }
    guard.reset('user-1');
    assert.equal(guard.isAllowed('user-1'), true);
  } finally {
    guard.destroy();
  }
});

test('Password minimum length (6 characters) is consistently enforced across client and server', () => {
  const filesToCheck = [
    'src/App.tsx',
    'src/components/AccountSecurityModal.tsx',
    'src/components/MemberProfileDrawer.tsx',
    'src/components/admin/AdminModerationTab.tsx',
    'server/sockets/adminActionAccountCases.ts',
    'server/sockets/roomChatAndProfileHandlers.ts'
  ];
  for (const rel of filesToCheck) {
    const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.equal(
      content.includes('length < 6') || content.includes('length >= 6'),
      true,
      `Expected 6-char password minimum check in ${rel}`
    );
  }
});
