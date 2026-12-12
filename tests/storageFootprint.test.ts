import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BG_ASPECT_MAX_BYTES,
  BG_ASPECT_MAX_ENTRIES,
  IGNORED_USERS_LOCAL_CAP,
  IGNORED_USERS_LOCAL_MAX_BYTES,
  PM_FOLDER_LOCAL_CAP,
  PM_FOLDER_LOCAL_MAX_BYTES,
  STARRED_MESSAGES_LOCAL_CAP,
  STARRED_MESSAGES_LOCAL_MAX_BYTES,
  STARRED_TEXT_MAX_LEN,
  compactBgDimensionsEntries,
  compactStarredMessagesForStorage,
  compactStringListForStorage
} from '../src/utils/compactLocalStorage';
import { saveUserPrefs, loadUserPrefs } from '../src/utils/userPrefsStorage';

test('compactStarredMessagesForStorage enforces 20-item cap, 160-char truncation, field stripping, and <= 4KB limit', () => {
  const shortList = Array.from({ length: 65 }, (_, i) => ({
    id: `msg-${i}`,
    username: `user_${i}`,
    displayName: `user_${i}`,
    text: `رسالة محفوظة رقم ${i}`,
    time: '12:30',
    extraMediaPayload: 'x'.repeat(2000)
  }));
  const shortCompacted = compactStarredMessagesForStorage(shortList);
  assert.equal(shortCompacted.length, 20);
  assert.ok(JSON.stringify(shortCompacted).length <= STARRED_MESSAGES_LOCAL_MAX_BYTES);
  for (const item of shortCompacted) {
    assert.equal('extraMediaPayload' in item, false);
    assert.equal('displayName' in item, false, 'Redundant identical displayName should be omitted');
  }

  const hugeList = Array.from({ length: 65 }, (_, i) => ({
    id: `msg-${i}`,
    username: `user_${i}`,
    displayName: `user_${i}`,
    text: 'أ'.repeat(300),
    time: '12:30'
  }));

  const compacted = compactStarredMessagesForStorage(hugeList);
  assert.ok(compacted.length > 0 && compacted.length <= STARRED_MESSAGES_LOCAL_CAP);
  assert.ok(JSON.stringify(compacted).length <= STARRED_MESSAGES_LOCAL_MAX_BYTES);
  for (const item of compacted) {
    assert.ok(item.text.length <= STARRED_TEXT_MAX_LEN);
  }

  // Byte budget still enforced when IDs/usernames are near max length
  const denseList = Array.from({ length: 20 }, (_, i) => ({
    id: `id-${String(i).padStart(2, '0')}-${'a'.repeat(70)}`,
    username: `u-${'b'.repeat(60)}`,
    displayName: `D-${'c'.repeat(60)}`,
    text: 't'.repeat(160),
    time: '2026-12-12 06:00'
  }));
  const denseCompacted = compactStarredMessagesForStorage(denseList);
  assert.ok(JSON.stringify(denseCompacted).length <= STARRED_MESSAGES_LOCAL_MAX_BYTES);
  assert.ok(denseCompacted.length > 0 && denseCompacted.length < 20);
});

test('compactBgDimensionsEntries enforces 80-entry cap, skips data URIs, and stays <= 4KB', () => {
  const entries: Array<[string, number]> = [
    ['data:image/png;base64,AAAA', 1.5],
    [`https://res.cloudinary.com/demo/image/upload/${'x'.repeat(300)}.webp`, 2.0]
  ];
  for (let i = 0; i < 150; i++) {
    entries.push([`https://res.cloudinary.com/demo/image/upload/v1/bg_${i}.webp`, 3.33333]);
  }

  const compacted = compactBgDimensionsEntries(entries);
  const keys = Object.keys(compacted);
  assert.ok(keys.length <= BG_ASPECT_MAX_ENTRIES);
  assert.ok(JSON.stringify(compacted).length <= BG_ASPECT_MAX_BYTES);
  assert.equal(compacted['data:image/png;base64,AAAA'], undefined);
  // Keeps newest entries
  assert.equal(compacted['https://res.cloudinary.com/demo/image/upload/v1/bg_149.webp'], 3.3333);
  assert.equal(compacted['https://res.cloudinary.com/demo/image/upload/v1/bg_0.webp'], undefined);
});

test('compactStringListForStorage deduplicates case-insensitively and enforces count and byte caps', () => {
  const raw = ['Alice', 'alice', '  Bob  ', '', 123, ...Array.from({ length: 120 }, (_, i) => `User_${i}_${'z'.repeat(40)}`)];
  const pmList = compactStringListForStorage(raw, PM_FOLDER_LOCAL_CAP, PM_FOLDER_LOCAL_MAX_BYTES);
  assert.ok(pmList.length <= PM_FOLDER_LOCAL_CAP);
  assert.ok(JSON.stringify(pmList).length <= PM_FOLDER_LOCAL_MAX_BYTES);
  assert.equal(pmList[0], 'Alice');
  assert.equal(pmList[1], 'Bob');

  const ignoredList = compactStringListForStorage(raw, IGNORED_USERS_LOCAL_CAP, IGNORED_USERS_LOCAL_MAX_BYTES);
  assert.ok(ignoredList.length <= IGNORED_USERS_LOCAL_CAP);
  assert.ok(JSON.stringify(ignoredList).length <= IGNORED_USERS_LOCAL_MAX_BYTES);
});

test('public/sw.js restricts font Cache Storage exclusively to core Cairo/Inter fonts', () => {
  const swSource = fs.readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8');
  const patternMatch = swSource.match(/isCoreFontAsset\s*=\s*([\s\S]*?);\s*if\s*\(isCoreFontAsset\)/);
  assert.ok(patternMatch, 'Expected isCoreFontAsset filter in public/sw.js');

  const coreRegexMatch = swSource.match(/\/\^\\\/fonts\\\/\(\?:cairo\|inter\)-\[a-z0-9_-\]\+\\\.woff2\$\/i/);
  assert.ok(coreRegexMatch, 'Expected core Cairo/Inter regex in public/sw.js');

  const coreFontRegex = /^\/fonts\/(?:cairo|inter)-[a-z0-9_-]+\.woff2$/i;
  const isCore = (p: string) => p === '/fonts/fonts.css' || coreFontRegex.test(p);

  assert.equal(isCore('/fonts/fonts.css'), true);
  assert.equal(isCore('/fonts/cairo-01.woff2'), true);
  assert.equal(isCore('/fonts/inter-09.woff2'), true);

  // Decorative fonts must bypass Service Worker Cache Storage
  assert.equal(isCore('/fonts/secondary-fonts.css'), false);
  assert.equal(isCore('/fonts/amiri.css'), false);
  assert.equal(isCore('/fonts/amiri-01.woff2'), false);
  assert.equal(isCore('/fonts/almarai-01.woff2'), false);
  assert.equal(isCore('/fonts/tajawal-01.woff2'), false);
  assert.equal(isCore('/fonts/aref-ruqaa-01.woff2'), false);
  assert.equal(isCore('/fonts/noto-naskh-arabic-01.woff2'), false);
});

test('userPrefsStorage strictly caps persisted preferences within 4.6 KB and strips data URIs', () => {
  const store = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;

  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); }
  };

  Object.defineProperty(globalThis, 'window', { value: { localStorage: mockStorage }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: mockStorage, configurable: true, writable: true });

  try {
    saveUserPrefs({
      username: 'Tester',
      displayName: 'مختبر',
      avatarUrl: 'data:image/png;base64,' + 'A'.repeat(20000),
      wallpaper: 'https://res.cloudinary.com/demo/image/upload/' + 'w'.repeat(400),
      nameGradient: 'g'.repeat(4500)
    });
    const raw = store.get('hassanpro_user_prefs') || '';
    assert.ok(raw.length > 0 && raw.length <= 4600);
    const loaded = loadUserPrefs();
    assert.equal(loaded.avatarUrl, undefined);
    assert.equal(loaded.username, 'Tester');
  } finally {
    if (prevWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
    else Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
    if (prevLocalStorage === undefined) Reflect.deleteProperty(globalThis, 'localStorage');
    else Object.defineProperty(globalThis, 'localStorage', { value: prevLocalStorage, configurable: true, writable: true });
  }
});

test('compaction helpers preserve non-matching displayName and safely handle corrupted non-array inputs', () => {
  const starred = compactStarredMessagesForStorage([
    {
      id: 'm1',
      username: 'hassan',
      displayName: 'حسان البرو',
      text: '',
      time: '06:00'
    },
    null,
    'corrupted'
  ]);
  assert.equal(starred.length, 1);
  assert.equal(starred[0]?.displayName, 'حسان البرو');

  assert.deepEqual(compactStarredMessagesForStorage(null as unknown as unknown[]), []);
  assert.deepEqual(compactStarredMessagesForStorage({} as unknown as unknown[]), []);
  assert.deepEqual(compactStringListForStorage(null as unknown as unknown[]), []);
  assert.deepEqual(compactStringListForStorage({ foo: 'bar' } as unknown as unknown[]), []);
});

test('bgDimensionsCache auto-compacts oversized legacy data on hydration and deletes invalid payloads', async () => {
  const store = new Map<string, string>();
  const legacyEntries: Record<string, number> = {};
  for (let i = 0; i < 150; i++) {
    legacyEntries[`https://res.cloudinary.com/demo/image/upload/v1/legacy_${i}.webp`] = 2.5;
  }
  store.set('hassan_member_bg_aspect_v1', JSON.stringify(legacyEntries));

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); }
  };
  Object.defineProperty(globalThis, 'window', { value: { localStorage: mockStorage }, configurable: true, writable: true });

  try {
    const mod = await import('../src/utils/bgDimensionsCache');
    const latest = mod.getCachedBgAspect('https://res.cloudinary.com/demo/image/upload/v1/legacy_149.webp');
    assert.equal(latest, 2.5);
    const evicted = mod.getCachedBgAspect('https://res.cloudinary.com/demo/image/upload/v1/legacy_0.webp');
    assert.equal(evicted, undefined);

    // Wait past the 200ms debounce so schedulePersist compacts localStorage in-place
    await new Promise((r) => setTimeout(r, 260));
    const persistedRaw = store.get('hassan_member_bg_aspect_v1') || '{}';
    const persistedParsed = JSON.parse(persistedRaw) as Record<string, number>;
    assert.ok(Object.keys(persistedParsed).length <= BG_ASPECT_MAX_ENTRIES);
    assert.ok(persistedRaw.length <= BG_ASPECT_MAX_BYTES);
  } finally {
    if (prevWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
    else Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
  }
});
