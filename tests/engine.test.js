const test = require('node:test');
const assert = require('node:assert/strict');

const engine = require('../engine.js');

const {
  SELECTORS,
  isFollowingPage,
  isFollowersPage,
  isProfilePostsPage,
  getProfileHandleFromUrl,
  parseWhitelist,
  extractUserInfo,
  detectRateLimit,
  createUnfollowController,
  createFollowBackController,
  createDeletePostsController,
} = engine;

// --- Minimal DOM mock helpers ---

function createMockButton({ userId, handle, followsYou = false, onClick }) {
  const cell = {
    textContent: handle ? `@${handle}` : '',
    querySelectorAll(selector) {
      if (selector === 'a[href^="/"]' && handle) {
        return [
          {
            getAttribute(attr) {
              return attr === 'href' ? `/${handle}` : null;
            },
          },
        ];
      }
      return [];
    },
    querySelector(selector) {
      if (selector === SELECTORS.followsYou && followsYou) {
        return { textContent: 'Follows you' };
      }
      return null;
    },
  };

  return {
    getAttribute(attr) {
      return attr === 'data-testid' ? userId : null;
    },
    closest(selector) {
      return selector === SELECTORS.userCell ? cell : null;
    },
    scrollIntoView() {},
    click() {
      if (onClick) onClick();
    },
  };
}

function createMockEnv({ url = 'https://x.com/alice/following', users = [], onScrollBatch } = {}) {
  let activeConfirm = null;
  let toasts = [];
  let buttons = [];
  const clickLog = [];
  let scrollCalls = 0;

  function buildButton(u) {
    return createMockButton({
      userId: u.userId,
      handle: u.handle,
      followsYou: u.followsYou,
      onClick() {
        clickLog.push({ type: 'unfollow', userId: u.userId, handle: u.handle });
        // Ensure sequential execution: no second confirm modal may be active concurrently.
        assert.equal(activeConfirm, null, `Concurrent unfollow click detected for ${u.handle}`);
        if (u.noModal) return;
        activeConfirm = {
          click() {
            clickLog.push({ type: 'confirm', userId: u.userId, handle: u.handle });
            activeConfirm = null;
            if (!u.keepAfterConfirm) {
              buttons = buttons.filter((b) => b.getAttribute('data-testid') !== u.userId);
            }
          },
        };
      },
    });
  }

  buttons = users.map(buildButton);

  const doc = {
    body: { scrollHeight: 2000 },
    querySelector(selector) {
      if (selector === SELECTORS.confirmButton) return activeConfirm;
      if (selector === SELECTORS.primaryColumn) return doc;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === SELECTORS.unfollowButton) return buttons.slice();
      if (selector === SELECTORS.toast) return toasts.slice();
      return [];
    },
  };

  const win = {
    location: { href: url },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {
      scrollCalls += 1;
      if (onScrollBatch) {
        const nextUsers = onScrollBatch(scrollCalls) || [];
        if (nextUsers.length > 0) {
          buttons.push(...nextUsers.map(buildButton));
        }
      }
    },
    scrollTo() {},
  };

  return {
    doc,
    win,
    clickLog,
    getScrollCalls: () => scrollCalls,
    setUrl: (nextUrl) => {
      win.location.href = nextUrl;
    },
    setToasts: (messages) => {
      toasts = messages.map((text) => ({ textContent: text }));
    },
  };
}

function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function waitUntil(predicate, maxTicks = 200) {
  for (let i = 0; i < maxTicks; i += 1) {
    if (predicate()) return;
    await flushMicrotasks();
  }
  throw new Error('Timed out waiting for condition in test');
}

// --- Tests ---

test('isFollowingPage accepts valid x.com and twitter.com following URLs and rejects others', () => {
  assert.equal(isFollowingPage('https://x.com/jack/following'), true);
  assert.equal(isFollowingPage('https://twitter.com/user_123/following/'), true);
  assert.equal(isFollowingPage('https://www.x.com/Dev_Account/following?s=20#top'), true);

  assert.equal(isFollowingPage('https://x.com/home'), false);
  assert.equal(isFollowingPage('https://x.com/i/following'), false);
  assert.equal(isFollowingPage('https://x.com/explore/following'), false);
  assert.equal(isFollowingPage('https://x.com/jack/followers'), false);
  assert.equal(isFollowingPage('https://x.com/jack'), false);
  assert.equal(isFollowingPage('https://example.com/jack/following'), false);
  assert.equal(isFollowingPage('not-a-url'), false);
  assert.equal(isFollowingPage(''), false);
});

test('parseWhitelist parses, strips @, lowercases, and deduplicates handles', () => {
  const set = parseWhitelist(' @Alice, bob;\n@CHARLIE  alice\t@Bob ');
  assert.deepEqual([...set], ['alice', 'bob', 'charlie']);
  assert.equal(parseWhitelist('   ').size, 0);
});

test('extractUserInfo extracts userId, handle, and followsYou status', () => {
  const btn = createMockButton({ userId: '12345-unfollow', handle: 'JaneDoe', followsYou: true });
  assert.deepEqual(extractUserInfo(btn), {
    userId: '12345-unfollow',
    handle: 'janedoe',
    followsYou: true,
  });
});

test('controller unfollows sequentially, resets retries on progress, and stops after retryLimit empty batches', async () => {
  let batchLoaded = false;
  const env = createMockEnv({
    users: [
      { userId: '1-unfollow', handle: 'one' },
      { userId: '2-unfollow', handle: 'two' },
    ],
    onScrollBatch(scrollCall) {
      // Load one more user after first empty check to confirm retryCount resets on progress.
      if (scrollCall === 2 && !batchLoaded) {
        batchLoaded = true;
        return [{ userId: '3-unfollow', handle: 'three' }];
      }
      return [];
    },
  });

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  const res = controller.start({ delaySeconds: 0.1, retryLimit: 2, enableJitter: false, scrollWaitMs: 0 });
  assert.equal(res.ok, true);

  await waitUntil(() => controller.getState().status === 'done');

  const finalState = controller.getState();
  assert.equal(finalState.stats.unfollowed, 3);
  assert.equal(finalState.stats.failed, 0);
  // Strictly alternating unfollow -> confirm for each user
  assert.deepEqual(env.clickLog, [
    { type: 'unfollow', userId: '1-unfollow', handle: 'one' },
    { type: 'confirm', userId: '1-unfollow', handle: 'one' },
    { type: 'unfollow', userId: '2-unfollow', handle: 'two' },
    { type: 'confirm', userId: '2-unfollow', handle: 'two' },
    { type: 'unfollow', userId: '3-unfollow', handle: 'three' },
    { type: 'confirm', userId: '3-unfollow', handle: 'three' },
  ]);
});

test('whitelist, skipFollowers, and maxUnfollows are respected', async () => {
  const env = createMockEnv({
    users: [
      { userId: '1-unfollow', handle: 'keepme', followsYou: false },
      { userId: '2-unfollow', handle: 'mutual', followsYou: true },
      { userId: '3-unfollow', handle: 'target1', followsYou: false },
      { userId: '4-unfollow', handle: 'target2', followsYou: false },
    ],
  });

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({
    delaySeconds: 0,
    retryLimit: 2,
    maxUnfollows: 1,
    skipFollowers: true,
    whitelist: '@keepme',
    enableJitter: false,
    scrollWaitMs: 0,
  });

  await waitUntil(() => controller.getState().status === 'done');
  const st = controller.getState();
  assert.equal(st.stats.skippedWhitelist, 1);
  assert.equal(st.stats.skippedFollowers, 1);
  assert.equal(st.stats.unfollowed, 1);
  assert.deepEqual(env.clickLog, [
    { type: 'unfollow', userId: '3-unfollow', handle: 'target1' },
    { type: 'confirm', userId: '3-unfollow', handle: 'target1' },
  ]);
});

test('dryRun simulates without clicking any unfollow or confirm buttons', async () => {
  const env = createMockEnv({
    users: [
      { userId: '1-unfollow', handle: 'alpha' },
      { userId: '2-unfollow', handle: 'beta' },
    ],
  });

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({ dryRun: true, retryLimit: 1, delaySeconds: 0, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => controller.getState().status === 'done');

  assert.equal(controller.getState().stats.unfollowed, 2);
  assert.equal(env.clickLog.length, 0);
});

test('pause, resume, and stop control execution cleanly', async () => {
  let releaseSleep;
  const env = createMockEnv({
    users: [
      { userId: '1-unfollow', handle: 'one' },
      { userId: '2-unfollow', handle: 'two' },
      { userId: '3-unfollow', handle: 'three' },
    ],
  });

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () =>
      new Promise((resolve) => {
        releaseSleep = resolve;
      }),
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 0.1, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => controller.getState().stats.unfollowed === 1 && typeof releaseSleep === 'function');

  const pauseRes = controller.pause();
  assert.equal(pauseRes.ok, true);
  assert.equal(controller.getState().status, 'paused');

  // Unblock the pending sleep; loop should remain paused before clicking user 2.
  const prevRelease = releaseSleep;
  releaseSleep = null;
  prevRelease();
  await flushMicrotasks();
  assert.equal(controller.getState().stats.unfollowed, 1);

  const resumeRes = controller.resume();
  assert.equal(resumeRes.ok, true);
  await waitUntil(() => controller.getState().stats.unfollowed === 2);

  const stopRes = controller.stop();
  assert.equal(stopRes.ok, true);
  assert.equal(controller.getState().status, 'stopped');
  if (releaseSleep) releaseSleep();
});

test('rate-limit toast auto-pauses into rate_limited state and allows resume', async () => {
  const env = createMockEnv({
    users: [
      { userId: '1-unfollow', handle: 'one' },
      { userId: '2-unfollow', handle: 'two' },
    ],
  });

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  // Trigger a rate-limit toast immediately
  env.setToasts(['Rate limit exceeded. Please try again later.']);

  controller.start({ delaySeconds: 0, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => controller.getState().status === 'rate_limited');

  assert.equal(controller.getState().stats.unfollowed, 1);

  // Clear toast and resume
  env.setToasts([]);
  controller.resume();
  await waitUntil(() => controller.getState().status === 'done');
  assert.equal(controller.getState().stats.unfollowed, 2);
});

test('detectRateLimit identifies rate limit toast patterns', () => {
  const makeDoc = (text) => ({
    querySelectorAll: () => [{ textContent: text }],
  });
  assert.equal(detectRateLimit(makeDoc('You are rate limited. Try again later.')), true);
  assert.equal(detectRateLimit(makeDoc('Unfollowed @user')), false);
});

test('unfollows more than 5 accounts across virtualized detached batches with auto-scrolling', async () => {
  let buttons = [];
  let scrollByCalls = 0;
  let scrollToCalls = 0;
  let stage = 0;
  const clickLog = [];
  let activeConfirm = null;

  function makeVirtualizedButton(idx) {
    const userId = `${idx}-unfollow`;
    const handle = `user${idx}`;
    const btn = createMockButton({
      userId,
      handle,
      onClick() {
        assert.equal(activeConfirm, null);
        clickLog.push(userId);
        activeConfirm = {
          click() {
            activeConfirm = null;
            btn.isConnected = false;
            buttons = buttons.filter((b) => b !== btn);
          },
        };
      },
    });
    btn.isConnected = true;
    return btn;
  }

  // Batch 1: 3 users
  buttons = [1, 2, 3].map(makeVirtualizedButton);

  const doc = {
    documentElement: { scrollHeight: 2000 },
    body: { scrollHeight: 2000 },
    querySelector(selector) {
      if (selector === SELECTORS.confirmButton) return activeConfirm;
      if (selector === SELECTORS.primaryColumn) return doc;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === SELECTORS.unfollowButton) return buttons.slice();
      return [];
    },
  };

  const win = {
    location: { href: 'https://x.com/alice/following' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy(_dx, dy) {
      scrollByCalls += 1;
      win.scrollY = Math.max(0, win.scrollY + dy);
      if (buttons.length === 0 && stage === 0) {
        stage = 1;
        // Batch 2: 3 more users + detached stale node from batch 1
        const stale = makeVirtualizedButton(999);
        stale.isConnected = false;
        buttons = [stale, makeVirtualizedButton(4), makeVirtualizedButton(5), makeVirtualizedButton(6)];
      } else if (buttons.filter((b) => b.isConnected !== false).length === 0 && stage === 1) {
        stage = 2;
        // Batch 3: 2 more users (total 8 > 5)
        buttons = [makeVirtualizedButton(7), makeVirtualizedButton(8)];
      }
    },
    scrollTo(_x, y) {
      scrollToCalls += 1;
      win.scrollY = y;
    },
  };

  const controller = createUnfollowController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 0, retryLimit: 2, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => controller.getState().status === 'done');

  const st = controller.getState();
  assert.equal(st.stats.unfollowed, 8);
  assert.equal(st.stats.failed, 0);
  assert.equal(clickLog.length, 8);
  assert.ok(scrollByCalls >= 8, `Expected auto-scrolling via scrollBy, got ${scrollByCalls}`);
  assert.ok(scrollToCalls >= 1, `Expected scrollTo bottom calls, got ${scrollToCalls}`);
});

test('waits patiently for loading spinner before counting retries and processes newly loaded users', async () => {
  let spinnerChecks = 0;
  let loadedBatch2 = false;
  let activeConfirm = null;

  function makeUser(idx) {
    const userId = `${idx}-unfollow`;
    const btn = createMockButton({
      userId,
      handle: `spinneruser${idx}`,
      onClick() {
        activeConfirm = {
          click() {
            activeConfirm = null;
            buttons = buttons.filter((b) => b !== btn);
          },
        };
      },
    });
    btn.isConnected = true;
    return btn;
  }

  let buttons = [makeUser(1)];

  const doc = {
    body: { scrollHeight: 1500 },
    querySelector(selector) {
      if (selector === SELECTORS.confirmButton) return activeConfirm;
      if (selector === SELECTORS.primaryColumn) return doc;
      if (selector === SELECTORS.progressBar) {
        if (!loadedBatch2) {
          spinnerChecks += 1;
          return { role: 'progressbar' };
        }
        return null;
      }
      return null;
    },
    querySelectorAll(selector) {
      if (selector === SELECTORS.unfollowButton) return buttons.slice();
      return [];
    },
  };

  const win = {
    location: { href: 'https://x.com/alice/following' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {
      if (!loadedBatch2 && spinnerChecks === 3) {
        loadedBatch2 = true;
        buttons = [makeUser(2)];
      }
    },
  };

  const controller = createUnfollowController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  // retryLimit: 1 would stop immediately if spinner wasn't respected
  controller.start({ delaySeconds: 0, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => controller.getState().status === 'done');

  const st = controller.getState();
  assert.equal(spinnerChecks, 3);
  assert.equal(st.stats.unfollowed, 2);
  assert.equal(st.stats.failed, 0);
});

test('counts direct -follow toggle and fallback dialog Unfollow button as unfollowed', async () => {
  let activeDialog = null;
  let directId = '10-unfollow';

  const directBtn = {
    isConnected: true,
    getAttribute(attr) {
      return attr === 'data-testid' ? directId : null;
    },
    closest(selector) {
      if (selector !== SELECTORS.userCell) return null;
      return {
        textContent: '@directuser',
        querySelectorAll: () => [{ getAttribute: () => '/directuser' }],
        querySelector: () => null,
      };
    },
    scrollIntoView() {},
    click() {
      // Immediately flips data-testid to -follow without opening confirmationSheetConfirm
      directId = '10-follow';
    },
  };

  let dialogOpen = false;
  const fallbackBtn = {
    isConnected: true,
    getAttribute(attr) {
      return attr === 'data-testid' ? '20-unfollow' : null;
    },
    closest(selector) {
      if (selector !== SELECTORS.userCell) return null;
      return {
        textContent: '@dialoguser',
        querySelectorAll: () => [{ getAttribute: () => '/dialoguser' }],
        querySelector: () => null,
      };
    },
    scrollIntoView() {},
    click() {
      dialogOpen = true;
      activeDialog = {
        querySelectorAll(sel) {
          if (sel === 'button, [role="button"]') {
            return [
              { textContent: 'Cancel', click() {} },
              {
                textContent: 'Unfollow',
                click() {
                  dialogOpen = false;
                  activeDialog = null;
                  buttons = buttons.filter((b) => b !== fallbackBtn);
                },
              },
            ];
          }
          return [];
        },
      };
    },
  };

  let buttons = [directBtn, fallbackBtn];

  const doc = {
    body: { scrollHeight: 1500 },
    querySelector(selector) {
      if (selector === SELECTORS.confirmButton) return null;
      if (selector === SELECTORS.primaryColumn) return doc;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === SELECTORS.unfollowButton) {
        return buttons.filter((b) => (b.getAttribute('data-testid') || '').endsWith('-unfollow'));
      }
      if (selector === SELECTORS.dialog) {
        return dialogOpen && activeDialog ? [activeDialog] : [];
      }
      return [];
    },
  };

  const win = {
    location: { href: 'https://x.com/alice/following' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {},
  };

  const controller = createUnfollowController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 0, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => controller.getState().status === 'done');

  const st = controller.getState();
  assert.equal(st.stats.unfollowed, 2);
  assert.equal(st.stats.failed, 0);
});

test('scrollHeight growth resets retry counter so loading continues', async () => {
  let scrollAttempts = 0;
  let activeConfirm = null;

  function makeUser(idx) {
    const btn = createMockButton({
      userId: `${idx}-unfollow`,
      handle: `growth${idx}`,
      onClick() {
        activeConfirm = {
          click() {
            activeConfirm = null;
            buttons = buttons.filter((b) => b !== btn);
          },
        };
      },
    });
    btn.isConnected = true;
    return btn;
  }

  let buttons = [makeUser(1)];

  const doc = {
    documentElement: { scrollHeight: 1000 },
    body: { scrollHeight: 1000 },
    querySelector(selector) {
      if (selector === SELECTORS.confirmButton) return activeConfirm;
      if (selector === SELECTORS.primaryColumn) return doc;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === SELECTORS.unfollowButton) return buttons.slice();
      return [];
    },
  };

  const win = {
    location: { href: 'https://x.com/alice/following' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {
      if (buttons.length === 0) {
        scrollAttempts += 1;
        // First two empty scroll attempts grow scrollHeight before yielding user 2 on attempt 2
        if (scrollAttempts === 1) {
          doc.documentElement.scrollHeight = 1500;
          doc.body.scrollHeight = 1500;
        } else if (scrollAttempts === 2) {
          doc.documentElement.scrollHeight = 2000;
          doc.body.scrollHeight = 2000;
          buttons = [makeUser(2)];
        }
      }
    },
    scrollTo() {},
  };

  const controller = createUnfollowController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  // With retryLimit: 2, attempt 1 would reach 1/2 and attempt 2 would have stopped if scrollHeight growth hadn't reset retryCount
  controller.start({ delaySeconds: 0, retryLimit: 2, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => controller.getState().status === 'done');

  const st = controller.getState();
  assert.equal(st.stats.unfollowed, 2);
  assert.equal(st.stats.failed, 0);
});

test('supports X 2026 Tailwind DOM without data-testid or role="dialog" and ignores Following nav tab', async () => {
  let navTabClicked = false;
  let portalConfirmBtn = null;
  const unfollowedHandles = [];

  const navTabBtn = {
    isConnected: true,
    tagName: 'BUTTON',
    textContent: 'Following',
    getAttribute(attr) {
      return attr === 'role' ? 'tab' : null;
    },
    closest(selector) {
      if (selector === '[role="tab"]' || (selector && selector.includes('[role="tablist"]'))) return navTabBtn;
      if (selector === 'button, [role="button"]') return navTabBtn;
      return null;
    },
    click() {
      navTabClicked = true;
    },
  };

  function makeTailwindRow(handle) {
    let labelText = 'Following';
    const row = {
      tagName: 'DIV',
      get textContent() {
        return `Display Name @${handle} ${labelText}`;
      },
      querySelectorAll(sel) {
        if (sel === 'a[href^="/"]') {
          return [{ getAttribute: (a) => (a === 'href' ? `/${handle}` : null) }];
        }
        if (sel === 'button, [role="button"]') {
          return [btn];
        }
        return [];
      },
      querySelector() {
        return null;
      },
      parentElement: null,
    };

    const btn = {
      isConnected: true,
      tagName: 'BUTTON',
      parentElement: row,
      get textContent() {
        // Represents <span class="min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap">Following</span>
        return labelText;
      },
      getAttribute() {
        return null; // No data-testid, no aria-label
      },
      closest(selector) {
        if (selector === 'button, [role="button"]') return btn;
        return null;
      },
      scrollIntoView() {},
      click() {
        portalConfirmBtn = {
          isConnected: true,
          tagName: 'BUTTON',
          textContent: 'Unfollow',
          getAttribute() {
            return null;
          },
          closest() {
            return null;
          },
          click() {
            unfollowedHandles.push(handle);
            labelText = 'Follow';
            portalConfirmBtn = null;
          },
        };
      },
    };

    return { row, btn };
  }

  const row1 = makeTailwindRow('tailwind_one');
  const row2 = makeTailwindRow('tailwind_two');
  const mainButtons = [navTabBtn, row1.btn, row2.btn];

  const mainEl = {
    querySelectorAll(selector) {
      if (selector === 'button, [role="button"]') {
        return mainButtons.slice();
      }
      return [];
    },
    querySelector() {
      return null;
    },
  };

  const doc = {
    body: { scrollHeight: 1600 },
    querySelector(selector) {
      if (selector === SELECTORS.main) return mainEl;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === `${SELECTORS.layers} button, ${SELECTORS.layers} [role="button"]`) {
        return portalConfirmBtn ? [portalConfirmBtn] : [];
      }
      return [];
    },
  };

  const win = {
    location: { href: 'https://x.com/alice/following' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {},
  };

  const controller = createUnfollowController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 0, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => controller.getState().status === 'done');

  const st = controller.getState();
  assert.equal(navTabClicked, false, 'Must not click the Following navigation tab');
  assert.deepEqual(unfollowedHandles, ['tailwind_one', 'tailwind_two']);
  assert.equal(st.stats.unfollowed, 2);
  assert.equal(st.stats.failed, 0);
});

test('supports aria-label="Following @handle" button switching directly to "Follow" text', async () => {
  let currentText = 'Following';
  let currentAria = 'Following @ariauser';

  const row = {
    tagName: 'DIV',
    get textContent() {
      return `@ariauser ${currentText}`;
    },
    querySelectorAll(sel) {
      if (sel === 'a[href^="/"]') return [{ getAttribute: () => '/ariauser' }];
      if (sel === 'button, [role="button"]') return [ariaBtn];
      return [];
    },
    querySelector: () => null,
    parentElement: null,
  };

  const ariaBtn = {
    isConnected: true,
    tagName: 'BUTTON',
    parentElement: row,
    get textContent() {
      return currentText;
    },
    getAttribute(attr) {
      if (attr === 'aria-label') return currentAria;
      return null;
    },
    closest(selector) {
      if (selector === 'button, [role="button"]') return ariaBtn;
      return null;
    },
    scrollIntoView() {},
    click() {
      currentText = 'Follow';
      currentAria = 'Follow @ariauser';
    },
  };

  const doc = {
    body: { scrollHeight: 1000 },
    querySelector(selector) {
      if (selector === SELECTORS.primaryColumn) return doc;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === 'button[aria-label], [role="button"][aria-label]') return [ariaBtn];
      if (selector === 'button, [role="button"]') return [ariaBtn];
      return [];
    },
  };

  const win = {
    location: { href: 'https://x.com/alice/following' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {},
  };

  const controller = createUnfollowController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 0, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => controller.getState().status === 'done');

  const st = controller.getState();
  assert.equal(st.stats.unfollowed, 1);
  assert.equal(st.stats.failed, 0);
});

// --- Delete Posts Tests ---

test('isProfilePostsPage validates profile URLs and rejects non-profile URLs', () => {
  assert.equal(isProfilePostsPage('https://x.com/wieserd'), true);
  assert.equal(isProfilePostsPage('https://x.com/wieserd/'), true);
  assert.equal(isProfilePostsPage('https://twitter.com/wieserd/with_replies'), true);
  assert.equal(isProfilePostsPage('https://x.com/wieserd/media'), true);
  assert.equal(isProfilePostsPage('https://x.com/wieserd/highlights'), true);
  assert.equal(getProfileHandleFromUrl('https://x.com/wieserd/with_replies'), 'wieserd');

  assert.equal(isProfilePostsPage('https://x.com/wieserd/following'), false);
  assert.equal(isProfilePostsPage('https://x.com/wieserd/followers'), false);
  assert.equal(isProfilePostsPage('https://x.com/wieserd/likes'), false);
  assert.equal(isProfilePostsPage('https://x.com/wieserd/status/12345'), false);
  assert.equal(isProfilePostsPage('https://x.com/home'), false);
  assert.equal(isProfilePostsPage('https://x.com/explore'), false);
  assert.equal(isProfilePostsPage('https://x.com/'), false);
  assert.equal(isProfilePostsPage('https://example.com/wieserd'), false);
});

test('delete posts supports x-button-slot menu -> id="base-ui-_r_1ec_" Delete -> confirmation modal', async () => {
  let activeMenu = null;
  let activeConfirmBtn = null;
  const deletedOrder = [];

  function makeBaseUiPost(statusId, text) {
    let replyBtnClicked = false;
    const replySlotBtn = {
      isConnected: true,
      getAttribute(attr) {
        if (attr === 'data-testid') return 'reply';
        if (attr === 'aria-label') return '0 Replies. Reply';
        return null;
      },
      click() {
        replyBtnClicked = true;
      },
    };

    const menuTriggerBtn = {
      isConnected: true,
      getAttribute(attr) {
        if (attr === 'aria-haspopup') return 'menu';
        return null;
      },
      closest(sel) {
        if (sel === 'button, [role="button"]') return menuTriggerBtn;
        return null;
      },
      scrollIntoView() {},
      click() {
        assert.equal(activeMenu, null, 'Concurrent menu open');
        assert.equal(replyBtnClicked, false, 'Must not click reply x-button-slot');

        const baseUiDeleteItem = {
          isConnected: true,
          textContent: 'Delete',
          getAttribute(attr) {
            return attr === 'id' ? 'base-ui-_r_1ec_' : null;
          },
          closest(sel) {
            if (sel && sel.includes('[id^="base-ui-"]')) return baseUiDeleteItem;
            return null;
          },
          click() {
            activeMenu = null;
            activeConfirmBtn = {
              isConnected: true,
              textContent: 'Delete',
              getAttribute: () => null,
              closest: () => null,
              click() {
                activeConfirmBtn = null;
                deletedOrder.push(statusId);
                post.isConnected = false;
                posts = posts.filter((p) => p !== post);
              },
            };
          },
        };

        // Inner span with class="relative min-w-0 flex-1"
        const innerLabel = {
          isConnected: true,
          textContent: 'Delete',
          closest(sel) {
            if (sel && sel.includes('[id^="base-ui-"]')) return baseUiDeleteItem;
            return null;
          },
        };

        activeMenu = { baseUiDeleteItem, innerLabel };
      },
    };

    const post = {
      isConnected: true,
      textContent: text,
      querySelector(sel) {
        if (sel === SELECTORS.caretButton || sel === SELECTORS.unretweetButton || sel === SELECTORS.socialContext) {
          return null;
        }
        return null;
      },
      querySelectorAll(sel) {
        if (sel === 'a[href*="/status/"]') {
          return [{ getAttribute: () => `/wieserd/status/${statusId}` }];
        }
        if (sel === SELECTORS.xButtonSlot) {
          // Include a reply x-button-slot first to verify it is skipped in favor of menu slot
          return [replySlotBtn, menuTriggerBtn];
        }
        return [];
      },
    };
    return post;
  }

  let posts = [makeBaseUiPost('101', 'First post'), makeBaseUiPost('102', 'Second post')];

  const doc = {
    body: { scrollHeight: 1500 },
    querySelector(selector) {
      if (selector === SELECTORS.primaryColumn) return doc;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === SELECTORS.tweetArticle) return posts.slice();
      if (selector === SELECTORS.baseUi) return activeMenu ? [activeMenu.baseUiDeleteItem] : [];
      if (selector === '.relative.min-w-0.flex-1') return activeMenu ? [activeMenu.innerLabel] : [];
      if (selector && selector.includes(SELECTORS.layers)) {
        return activeConfirmBtn ? [activeConfirmBtn] : [];
      }
      return [];
    },
  };

  const win = {
    location: { href: 'https://x.com/wieserd' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {},
  };

  const controller = createDeletePostsController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 0, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => controller.getState().status === 'done');

  const st = controller.getState();
  assert.deepEqual(deletedOrder, ['101', '102']);
  assert.equal(st.stats.deleted, 2);
  assert.equal(st.stats.failed, 0);
});

test('delete posts undoes reposts when undoReposts=true and skips reposts & non-deletable posts cleanly', async () => {
  let activeRepostConfirm = null;
  let activeDropdown = null;
  let repostUndone = false;

  const repostEl = {
    isConnected: true,
    textContent: 'You reposted someone else post',
    querySelector(sel) {
      if (sel === SELECTORS.unretweetButton && !repostUndone) {
        return {
          isConnected: true,
          scrollIntoView() {},
          click() {
            activeRepostConfirm = {
              isConnected: true,
              textContent: 'Undo repost',
              click() {
                repostUndone = true;
                activeRepostConfirm = null;
                repostEl.isConnected = false;
                posts = posts.filter((p) => p !== repostEl);
              },
            };
          },
        };
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'a[href*="/status/"]') return [{ getAttribute: () => '/other/status/201' }];
      return [];
    },
  };

  const otherPersonPost = {
    isConnected: true,
    textContent: 'Post without delete option in menu',
    querySelector(sel) {
      if (sel === SELECTORS.caretButton) {
        return {
          isConnected: true,
          scrollIntoView() {},
          click() {
            // Dropdown opens with Mute/Block, no Delete item
            activeDropdown = { isConnected: true, textContent: 'Mute' };
          },
        };
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'a[href*="/status/"]') return [{ getAttribute: () => '/other/status/202' }];
      return [];
    },
  };

  let posts = [repostEl, otherPersonPost];

  const doc = {
    body: { scrollHeight: 1500 },
    dispatchEvent() {
      activeDropdown = null;
    },
    querySelector(selector) {
      if (selector === SELECTORS.primaryColumn) return doc;
      if (selector === SELECTORS.unretweetConfirm) return activeRepostConfirm;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === SELECTORS.tweetArticle) return posts.slice();
      if (selector === SELECTORS.dropdown) return activeDropdown ? [activeDropdown] : [];
      return [];
    },
  };

  const win = {
    location: { href: 'https://x.com/wieserd' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {},
  };

  // Run 1: undoReposts = true -> undoes repost (201) and skips non-deletable (202)
  const ctrl1 = createDeletePostsController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });
  ctrl1.start({ delaySeconds: 0, retryLimit: 1, undoReposts: true, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => ctrl1.getState().status === 'done');

  assert.equal(ctrl1.getState().stats.undoneReposts, 1);
  assert.equal(ctrl1.getState().stats.skipped, 1);
  assert.equal(ctrl1.getState().stats.failed, 0);

  // Run 2: undoReposts = false -> skips repost instead of undoing
  repostUndone = false;
  repostEl.isConnected = true;
  posts = [repostEl];
  const ctrl2 = createDeletePostsController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });
  ctrl2.start({ delaySeconds: 0, retryLimit: 1, undoReposts: false, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => ctrl2.getState().status === 'done');

  assert.equal(ctrl2.getState().stats.undoneReposts, 0);
  assert.equal(ctrl2.getState().stats.skipped, 1);
});

test('delete posts supports dryRun, excludeKeywords, maxDeletes, pause/resume/stop, and scrolling with spinner', async () => {
  // Part A: dryRun + excludeKeywords + maxDeletes
  const makeDryPost = (id, text) => ({
    isConnected: true,
    textContent: text,
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === 'a[href*="/status/"]' ? [{ getAttribute: () => `/wieserd/status/${id}` }] : []),
  });

  let posts = [
    makeDryPost('301', 'This is a pinned announcement'),
    makeDryPost('302', 'Regular old tweet 1'),
    makeDryPost('303', 'Regular old tweet 2'),
  ];

  const docA = {
    body: { scrollHeight: 1500 },
    querySelector: (s) => (s === SELECTORS.primaryColumn ? docA : null),
    querySelectorAll: (s) => (s === SELECTORS.tweetArticle ? posts.slice() : []),
  };
  const winA = {
    location: { href: 'https://x.com/wieserd' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {},
  };

  const ctrlA = createDeletePostsController({
    doc: docA,
    win: winA,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });
  ctrlA.start({
    dryRun: true,
    excludeKeywords: 'pinned, keep',
    maxDeletes: 1,
    retryLimit: 1,
    delaySeconds: 0,
    enableJitter: false,
    scrollWaitMs: 0,
  });
  await waitUntil(() => ctrlA.getState().status === 'done');
  assert.equal(ctrlA.getState().stats.skipped, 1);
  assert.equal(ctrlA.getState().stats.deleted, 1);

  // Part B: multi-batch scroll + spinner wait + pause/resume/stop
  let spinnerChecks = 0;
  let batch2Loaded = false;
  let releaseSleep = null;
  let batchPosts = [makeDryPost('401', 'Batch 1 post'), makeDryPost('402', 'Batch 1 second')];

  const docB = {
    body: { scrollHeight: 1500 },
    querySelector(s) {
      if (s === SELECTORS.primaryColumn) return docB;
      if (s === SELECTORS.progressBar && !batch2Loaded && batchPosts.length === 0) {
        spinnerChecks += 1;
        return { role: 'progressbar' };
      }
      return null;
    },
    querySelectorAll: (s) => (s === SELECTORS.tweetArticle ? batchPosts.slice() : []),
  };
  const winB = {
    location: { href: 'https://x.com/wieserd' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {
      // Remove processed dry-run posts from viewport as we scroll
      if (ctrlB.getState().stats.deleted >= 2 && !batch2Loaded && spinnerChecks === 0) {
        batchPosts = [];
      }
    },
    scrollTo() {
      if (!batch2Loaded && spinnerChecks === 2) {
        batch2Loaded = true;
        batchPosts = [makeDryPost('403', 'Batch 2 post')];
      }
    },
  };

  let blockNextSleep = true;
  const ctrlB = createDeletePostsController({
    doc: docB,
    win: winB,
    sleepFn: () => {
      if (blockNextSleep) {
        blockNextSleep = false;
        return new Promise((resolve) => {
          releaseSleep = resolve;
        });
      }
      return Promise.resolve();
    },
    randomFn: () => 0,
  });

  ctrlB.start({ dryRun: true, delaySeconds: 0.1, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => ctrlB.getState().stats.deleted === 1 && typeof releaseSleep === 'function');

  ctrlB.pause();
  assert.equal(ctrlB.getState().status, 'paused');
  const prevRelease = releaseSleep;
  releaseSleep = null;
  prevRelease();
  await flushMicrotasks();
  assert.equal(ctrlB.getState().stats.deleted, 1);

  ctrlB.resume();
  await waitUntil(() => ctrlB.getState().stats.deleted === 3);

  // Stop while active or let finish
  if (ctrlB.getState().status !== 'done') {
    ctrlB.stop();
    assert.equal(ctrlB.getState().status, 'stopped');
  }
  assert.equal(spinnerChecks, 2);
});

// --- Tailwind Follower Protection & X Follow Back Tests ---

test('skips Tailwind "Follows you" and "Folgt dir" badges without userFollowIndicator when skipFollowers defaults to true', async () => {
  let activeConfirm = null;
  const unfollowedHandles = [];

  function makeTailwindUser(handle, badgeText) {
    let label = 'Following';
    const badgeNodes = badgeText ? [{ textContent: badgeText }] : [];
    const row = {
      tagName: 'DIV',
      get textContent() {
        return `@${handle} ${badgeText || ''} ${label}`;
      },
      querySelectorAll(sel) {
        if (sel === 'a[href^="/"]') return [{ getAttribute: () => `/${handle}` }];
        if (sel === 'button, [role="button"]') return [btn];
        if (sel === 'span, div, p') return badgeNodes;
        return [];
      },
      querySelector() {
        return null; // NO [data-testid="userFollowIndicator"]
      },
      parentElement: null,
    };

    const btn = {
      isConnected: true,
      tagName: 'BUTTON',
      parentElement: row,
      get textContent() {
        return label;
      },
      getAttribute() {
        return null;
      },
      closest(sel) {
        return sel === 'button, [role="button"]' ? btn : null;
      },
      scrollIntoView() {},
      click() {
        activeConfirm = {
          isConnected: true,
          tagName: 'BUTTON',
          textContent: 'Unfollow',
          getAttribute: () => null,
          closest: () => null,
          click() {
            activeConfirm = null;
            unfollowedHandles.push(handle);
            label = 'Follow';
          },
        };
      },
    };
    return btn;
  }

  // Run 1: default skipFollowers (omitted -> defaults to true)
  const btns1 = [
    makeTailwindUser('mutual_en', 'Follows you'),
    makeTailwindUser('mutual_de', 'Folgt dir'),
    makeTailwindUser('non_mutual', ''),
  ];

  const main1 = {
    querySelectorAll: (s) => (s === 'button, [role="button"]' ? btns1.slice() : []),
    querySelector: () => null,
  };
  const doc1 = {
    body: { scrollHeight: 1500 },
    querySelector: (s) => (s === SELECTORS.main ? main1 : null),
    querySelectorAll: (s) =>
      s && s.includes(SELECTORS.layers) ? (activeConfirm ? [activeConfirm] : []) : [],
  };
  const win1 = {
    location: { href: 'https://x.com/alice/following' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {},
  };

  const ctrl1 = createUnfollowController({
    doc: doc1,
    win: win1,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });
  ctrl1.start({ delaySeconds: 0, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => ctrl1.getState().status === 'done');

  assert.equal(ctrl1.getState().stats.skippedFollowers, 2);
  assert.equal(ctrl1.getState().stats.unfollowed, 1);
  assert.deepEqual(unfollowedHandles, ['non_mutual']);

  // Run 2: explicit skipFollowers: false unfollows all
  unfollowedHandles.length = 0;
  const btns2 = [makeTailwindUser('mutual_en', 'Follows you'), makeTailwindUser('non_mutual', '')];
  const main2 = {
    querySelectorAll: (s) => (s === 'button, [role="button"]' ? btns2.slice() : []),
    querySelector: () => null,
  };
  const doc2 = {
    body: { scrollHeight: 1500 },
    querySelector: (s) => (s === SELECTORS.main ? main2 : null),
    querySelectorAll: (s) =>
      s && s.includes(SELECTORS.layers) ? (activeConfirm ? [activeConfirm] : []) : [],
  };

  const ctrl2 = createUnfollowController({
    doc: doc2,
    win: win1,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });
  ctrl2.start({ skipFollowers: false, delaySeconds: 0, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => ctrl2.getState().status === 'done');

  assert.equal(ctrl2.getState().stats.skippedFollowers, 0);
  assert.equal(ctrl2.getState().stats.unfollowed, 2);
  assert.deepEqual(unfollowedHandles, ['mutual_en', 'non_mutual']);
});

test('isFollowersPage and X createFollowBackController support classic and Tailwind buttons, exclusions, dryRun, and maxFollows', async () => {
  assert.equal(isFollowersPage('https://x.com/alice/followers'), true);
  assert.equal(isFollowersPage('https://twitter.com/alice/verified_followers/'), true);
  assert.equal(isFollowersPage('https://x.com/alice/followers_you_follow'), true);
  assert.equal(isFollowersPage('https://x.com/alice/following'), false);
  assert.equal(isFollowersPage('https://x.com/home'), false);

  const followedHandles = [];

  // Classic data-testid="-follow" button -> flips to -unfollow
  let classicTestId = '10-follow';
  const classicCell = {
    textContent: '@classicfollower',
    querySelectorAll: (s) => (s === 'a[href^="/"]' ? [{ getAttribute: () => '/classicfollower' }] : []),
    querySelector: () => null,
  };
  const classicBtn = {
    isConnected: true,
    get textContent() {
      return classicTestId.endsWith('-follow') ? 'Follow back' : 'Following';
    },
    getAttribute(attr) {
      return attr === 'data-testid' ? classicTestId : null;
    },
    closest(sel) {
      if (sel === SELECTORS.userCell) return classicCell;
      if (sel === 'button, [role="button"]') return classicBtn;
      return null;
    },
    scrollIntoView() {},
    click() {
      classicTestId = '10-unfollow';
      followedHandles.push('classicfollower');
    },
  };

  // Tailwind "Follow back" button without data-testid -> transitions to "Pending"
  function makeTailwindFollower(handle, nextStateText) {
    let label = 'Follow back';
    const row = {
      tagName: 'DIV',
      get textContent() {
        return `@${handle} ${label}`;
      },
      querySelectorAll(sel) {
        if (sel === 'a[href^="/"]') return [{ getAttribute: () => `/${handle}` }];
        if (sel === 'button, [role="button"]') return [btn];
        return [];
      },
      querySelector: () => null,
      parentElement: null,
    };
    const btn = {
      isConnected: true,
      tagName: 'BUTTON',
      parentElement: row,
      get textContent() {
        return label;
      },
      getAttribute: () => null,
      closest(sel) {
        return sel === 'button, [role="button"]' ? btn : null;
      },
      scrollIntoView() {},
      click() {
        label = nextStateText;
        followedHandles.push(handle);
      },
    };
    return btn;
  }

  const excludedBtn = makeTailwindFollower('spambot', 'Following');
  const pendingBtn = makeTailwindFollower('privateacct', 'Pending');
  const extraBtn = makeTailwindFollower('extrauser', 'Following');
  const allButtons = [classicBtn, excludedBtn, pendingBtn, extraBtn];

  const doc = {
    body: { scrollHeight: 1500 },
    querySelector: (s) => (s === SELECTORS.primaryColumn ? doc : null),
    querySelectorAll(s) {
      if (s === SELECTORS.followButton) {
        return allButtons.filter((b) => (b.getAttribute('data-testid') || '').endsWith('-follow'));
      }
      if (s === 'button, [role="button"]') return allButtons.slice();
      return [];
    },
  };
  const win = {
    location: { href: 'https://x.com/alice/followers' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {},
  };

  const controller = createFollowBackController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({
    excludeHandles: '@spambot',
    maxFollows: 2,
    delaySeconds: 0,
    retryLimit: 1,
    enableJitter: false,
    scrollWaitMs: 0,
  });
  await waitUntil(() => controller.getState().status === 'done');

  const st = controller.getState();
  assert.equal(st.stats.skipped, 1);
  assert.equal(st.stats.followed, 2);
  assert.equal(st.stats.failed, 0);
  assert.deepEqual(followedHandles, ['classicfollower', 'privateacct']);

  // Dry run check
  const dryBtn = makeTailwindFollower('dryuser', 'Following');
  const docDry = {
    body: { scrollHeight: 1000 },
    querySelector: (s) => (s === SELECTORS.primaryColumn ? docDry : null),
    querySelectorAll: (s) => (s === 'button, [role="button"]' ? [dryBtn] : []),
  };
  const dryClicksBefore = followedHandles.length;
  const ctrlDry = createFollowBackController({
    doc: docDry,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });
  ctrlDry.start({ dryRun: true, delaySeconds: 0, retryLimit: 1, enableJitter: false, scrollWaitMs: 0 });
  await waitUntil(() => ctrlDry.getState().status === 'done');
  assert.equal(ctrlDry.getState().stats.followed, 1);
  assert.equal(followedHandles.length, dryClicksBefore);
});

test('accepts 1-segment /following & /followers URLs and finds 9-level nested Tailwind rows', () => {
  assert.equal(isFollowingPage('https://x.com/following'), true);
  assert.equal(isFollowingPage('https://twitter.com/following/'), true);
  assert.equal(isFollowersPage('https://x.com/followers'), true);
  assert.equal(isFollowersPage('https://twitter.com/followers/'), true);

  let btnRef = null;
  const rowRoot = {
    tagName: 'DIV',
    textContent: '@deepuser Follows you Follow back',
    querySelectorAll(sel) {
      if (sel === 'a[href^="/"]') return [{ getAttribute: () => '/deepuser' }];
      if (sel === 'button, [role="button"]') return [btnRef];
      if (sel === 'span, div, p') return [{ textContent: 'Follows you' }];
      return [];
    },
    querySelector: () => null,
    parentElement: { tagName: 'SECTION' },
  };

  // Wrap 9 levels deep inside rowRoot
  let current = rowRoot;
  for (let i = 0; i < 9; i += 1) {
    current = {
      tagName: 'DIV',
      textContent: 'Follow back',
      querySelectorAll: (sel) => (sel === 'button, [role="button"]' ? [btnRef] : []),
      querySelector: () => null,
      parentElement: current,
    };
  }

  btnRef = {
    isConnected: true,
    tagName: 'BUTTON',
    textContent: 'Follow back',
    getAttribute: () => null,
    closest: (sel) => (sel === 'button, [role="button"]' ? btnRef : null),
    parentElement: current,
  };

  const info = extractUserInfo(btnRef);
  assert.equal(info.handle, 'deepuser');
  assert.equal(info.followsYou, true);
});
