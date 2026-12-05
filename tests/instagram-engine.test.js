const test = require('node:test');
const assert = require('node:assert/strict');

const engine = require('../instagram-engine.js');

const {
  SELECTORS,
  isInstagramHostUrl,
  isFollowingUrl,
  isFollowersUrl,
  isFollowingContext,
  isFollowersContext,
  parseInstagramUsername,
  parseExceptionList,
  parseExceptions,
  findScrollContainer,
  extractUserInfo,
  detectRateLimit,
  createUnfollowController,
  createFollowBackController,
} = engine;

function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function waitUntil(predicate, maxTicks = 300) {
  for (let i = 0; i < maxTicks; i += 1) {
    if (predicate()) return;
    await flushMicrotasks();
  }
  throw new Error('Timed out waiting for condition in test');
}

function createMockEnv({
  url = 'https://www.instagram.com/my_account/',
  dialogHeading = 'Following',
  hasDialog = true,
  users = [],
  onScrollBatch,
  buttonLabel = 'Following',
  confirmLabel = 'Unfollow',
  followLabel = 'Follow',
} = {}) {
  let activeConfirmDialog = null;
  let rateLimitDialogs = [];
  let alerts = [];
  let dialogOpen = hasDialog;
  const clickLog = [];
  let scrollCalls = 0;

  const followingDialog = {
    nodeType: 1,
    isConnected: true,
    matches(sel) {
      return sel === SELECTORS.dialog;
    },
    closest(sel) {
      return sel === SELECTORS.dialog ? followingDialog : null;
    },
    querySelectorAll(sel) {
      if (sel === SELECTORS.heading) {
        return dialogHeading
          ? [
              {
                textContent: dialogHeading,
                closest(s) {
                  return s === SELECTORS.dialog ? followingDialog : null;
                },
              },
            ]
          : [];
      }
      if (sel === 'div, ul, section') {
        return [scrollContainer];
      }
      if (sel === 'a[href]') {
        return rows.flatMap((r) => (r.handle ? [r.link] : []));
      }
      if (sel === 'button, [role="button"]') {
        return rows.map((r) => r.button);
      }
      return [];
    },
    querySelector() {
      return null;
    },
  };

  const scrollContainer = {
    nodeType: 1,
    isConnected: true,
    scrollTop: 0,
    clientHeight: 400,
    scrollHeight: 1200,
    closest(sel) {
      return sel === SELECTORS.dialog ? followingDialog : null;
    },
    scrollBy(_dx, dy) {
      this.scrollTop = Math.max(0, this.scrollTop + dy);
      scrollCalls += 1;
      if (onScrollBatch) {
        const next = onScrollBatch(scrollCalls, this) || [];
        if (next.length > 0) {
          this.scrollHeight += next.length * 64;
          rows.push(...next.map(buildRow));
        }
      }
    },
    scrollTo(_x, y) {
      this.scrollTop = y;
      scrollCalls += 1;
      if (onScrollBatch) {
        const next = onScrollBatch(scrollCalls, this) || [];
        if (next.length > 0) {
          this.scrollHeight += next.length * 64;
          rows.push(...next.map(buildRow));
        }
      }
    },
    dispatchEvent() {},
    querySelectorAll(sel) {
      if (sel === 'a[href]') {
        return rows.flatMap((r) => (r.handle ? [r.link] : []));
      }
      if (sel === 'button, [role="button"]') {
        return rows.map((r) => r.button);
      }
      return [];
    },
  };

  function buildRow(u) {
    const label = u.buttonLabel || buttonLabel;
    const cLabel = u.confirmLabel || confirmLabel;
    const fLabel = u.followLabel || followLabel;

    const link = {
      getAttribute(attr) {
        return attr === 'href' ? `/${u.handle}/` : null;
      },
    };

    const rowEl = {
      handle: u.handle || '',
      link,
      button: null,
      isConnected: true,
      tagName: 'DIV',
      textContent: u.handle ? `${u.handle}` : 'Unknown User',
      parentElement: null,
      matches() {
        return false;
      },
      getBoundingClientRect() {
        return { height: 64 };
      },
      querySelectorAll(sel) {
        if (sel === 'a[href]') {
          return u.handle ? [link] : [];
        }
        if (sel === 'img[alt]') {
          return u.hasAvatar
            ? [{ getAttribute: (attr) => (attr === 'alt' ? 'Profile picture' : null) }]
            : [];
        }
        if (sel === 'button, [role="button"]') {
          return rowEl.button ? [rowEl.button] : [];
        }
        return [];
      },
    };

    const btn = {
      nodeType: 1,
      isConnected: true,
      textContent: label,
      parentElement: rowEl,
      getAttribute() {
        return null;
      },
      closest(sel) {
        if (sel === 'button, [role="button"]') return btn;
        if (sel === SELECTORS.dialog) return dialogOpen ? followingDialog : null;
        return null;
      },
      scrollIntoView() {},
      getBoundingClientRect() {
        return { height: 36 };
      },
      click() {
        clickLog.push({ type: 'unfollow', handle: u.handle || '' });
        assert.equal(activeConfirmDialog, null, `Concurrent unfollow click detected for ${u.handle}`);

        if (u.directUnfollow) {
          btn.textContent = fLabel;
          return;
        }
        if (u.noModal) {
          return;
        }

        const confirmBtn = {
          nodeType: 1,
          isConnected: true,
          textContent: cLabel,
          closest(sel) {
            return sel === SELECTORS.dialog ? activeConfirmDialog : null;
          },
          click() {
            clickLog.push({ type: 'confirm', handle: u.handle || '' });
            activeConfirmDialog = null;
            if (!u.keepAfterConfirm) {
              btn.textContent = fLabel;
              rows = rows.filter((r) => r !== rowEl);
            }
            if (typeof u.onConfirm === 'function') {
              u.onConfirm();
            }
          },
        };

        activeConfirmDialog = {
          nodeType: 1,
          isConnected: true,
          closest(sel) {
            return sel === SELECTORS.dialog ? activeConfirmDialog : null;
          },
          querySelectorAll(sel) {
            if (sel === SELECTORS.heading) return [];
            if (sel === 'button, [role="button"]') return [confirmBtn];
            return [];
          },
        };
      },
    };

    rowEl.button = btn;
    return rowEl;
  }

  let rows = users.map(buildRow);

  const mainEl = {
    nodeType: 1,
    isConnected: true,
    querySelectorAll(sel) {
      if (sel === 'button, [role="button"]') {
        return rows.map((r) => r.button);
      }
      return [];
    },
    querySelector() {
      return null;
    },
  };

  const doc = {
    body: { scrollHeight: 2000 },
    documentElement: { scrollHeight: 2000 },
    scrollingElement: { scrollTop: 0 },
    querySelector(sel) {
      if (sel === SELECTORS.main) return mainEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === SELECTORS.dialog) {
        const list = [];
        if (dialogOpen) list.push(followingDialog);
        if (activeConfirmDialog) list.push(activeConfirmDialog);
        list.push(...rateLimitDialogs);
        return list;
      }
      if (sel === SELECTORS.alert) {
        return alerts.slice();
      }
      if (sel === 'button, [role="button"]') {
        return rows.map((r) => r.button);
      }
      return [];
    },
  };

  const win = {
    location: { href: url },
    innerHeight: 800,
    scrollY: 0,
    getComputedStyle(el) {
      if (el === scrollContainer) {
        return { display: 'block', visibility: 'visible', overflowY: 'auto' };
      }
      return { display: 'block', visibility: 'visible', overflowY: 'visible' };
    },
    scrollBy(_dx, dy) {
      scrollCalls += 1;
      win.scrollY = Math.max(0, win.scrollY + dy);
      if (!dialogOpen && onScrollBatch) {
        const next = onScrollBatch(scrollCalls, null) || [];
        if (next.length > 0) {
          rows.push(...next.map(buildRow));
        }
      }
    },
    scrollTo(_x, y) {
      scrollCalls += 1;
      win.scrollY = y;
    },
  };

  return {
    doc,
    win,
    followingDialog,
    scrollContainer,
    clickLog,
    getScrollCalls: () => scrollCalls,
    getRows: () => rows,
    setUrl(nextUrl) {
      win.location.href = nextUrl;
    },
    setDialogOpen(open) {
      dialogOpen = open;
    },
    setRateLimitDialog(text) {
      rateLimitDialogs = text
        ? [
            {
              nodeType: 1,
              isConnected: true,
              textContent: text,
              querySelectorAll() {
                return [];
              },
            },
          ]
        : [];
    },
    setAlerts(messages) {
      alerts = messages.map((text) => ({ textContent: text }));
    },
  };
}

// --- Tests ---

test('parseInstagramUsername normalizes handles and Instagram URLs and rejects invalid/reserved values', () => {
  assert.equal(parseInstagramUsername('@Alice.Smith_99'), 'alice.smith_99');
  assert.equal(parseInstagramUsername('  bob_2026/ '), 'bob_2026');
  assert.equal(parseInstagramUsername('https://www.instagram.com/carol.dev/?hl=en'), 'carol.dev');
  assert.equal(parseInstagramUsername('instagram.com/dave.ok/'), 'dave.ok');
  assert.equal(parseInstagramUsername('https://m.instagram.com/eve_123/following/'), 'eve_123');

  assert.equal(parseInstagramUsername('https://www.instagram.com/explore/'), '');
  assert.equal(parseInstagramUsername('https://www.instagram.com/p/ABC123/'), '');
  assert.equal(parseInstagramUsername('https://www.instagram.com/reels/XYZ/'), '');
  assert.equal(parseInstagramUsername('https://x.com/alice'), '');
  assert.equal(parseInstagramUsername('not valid!'), '');
  assert.equal(parseInstagramUsername('...'), '');
  assert.equal(parseInstagramUsername(''), '');
});

test('parseExceptionList and parseExceptions parse delimited lists and arrays with deduplication', () => {
  const list = parseExceptionList(
    '@Alice, bob.smith;\nhttps://www.instagram.com/carol/?hl=en  @alice explore dave_1'
  );
  assert.deepEqual(list, ['alice', 'bob.smith', 'carol', 'dave_1']);

  const set = parseExceptions(['@Alice', 'BOB', 'https://instagram.com/alice/']);
  assert.deepEqual(Array.from(set), ['alice', 'bob']);
});

test('URL and Following context detection accepts Following modal and /following/ page, rejects Followers', () => {
  assert.equal(isInstagramHostUrl('https://www.instagram.com/alice/'), true);
  assert.equal(isInstagramHostUrl('https://instagram.com/'), true);
  assert.equal(isInstagramHostUrl('https://x.com/alice/following'), false);

  assert.equal(isFollowingUrl('https://www.instagram.com/alice.smith/following/'), true);
  assert.equal(isFollowingUrl('https://instagram.com/alice/following'), true);
  assert.equal(isFollowingUrl('https://www.instagram.com/alice/followers/'), false);
  assert.equal(isFollowersUrl('https://www.instagram.com/alice/followers/'), true);

  // Modal open on profile page -> Following context true
  const followingModalEnv = createMockEnv({
    url: 'https://www.instagram.com/myaccount/',
    dialogHeading: 'Following',
    hasDialog: true,
  });
  assert.equal(
    isFollowingContext(followingModalEnv.win.location.href, followingModalEnv.doc, followingModalEnv.win),
    true
  );

  // Followers modal on profile page -> false
  const followersModalEnv = createMockEnv({
    url: 'https://www.instagram.com/myaccount/',
    dialogHeading: 'Followers',
    hasDialog: true,
  });
  assert.equal(
    isFollowingContext(followersModalEnv.win.location.href, followersModalEnv.doc, followersModalEnv.win),
    false
  );

  // Plain profile page with no modal -> false
  const plainProfileEnv = createMockEnv({
    url: 'https://www.instagram.com/myaccount/',
    hasDialog: false,
  });
  assert.equal(
    isFollowingContext(plainProfileEnv.win.location.href, plainProfileEnv.doc, plainProfileEnv.win),
    false
  );

  // Full-page /following/ view without modal -> true
  const fullPageFollowingEnv = createMockEnv({
    url: 'https://www.instagram.com/myaccount/following/',
    hasDialog: false,
  });
  assert.equal(
    isFollowingContext(
      fullPageFollowingEnv.win.location.href,
      fullPageFollowingEnv.doc,
      fullPageFollowingEnv.win
    ),
    true
  );
});

test('sequentially unfollows accounts via confirmation dialog without concurrent modals', async () => {
  const env = createMockEnv({
    users: [{ handle: 'alice' }, { handle: 'bob.dev' }, { handle: 'carol_1' }],
  });

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  const res = controller.start({
    delaySeconds: 0,
    retryLimit: 2,
    scrollWaitMs: 0,
    enableJitter: false,
  });
  assert.equal(res.ok, true);

  await waitUntil(() => controller.getState().status === 'done');

  const finalState = controller.getState();
  assert.equal(finalState.stats.unfollowed, 3);
  assert.equal(finalState.stats.failed, 0);
  assert.deepEqual(env.clickLog, [
    { type: 'unfollow', handle: 'alice' },
    { type: 'confirm', handle: 'alice' },
    { type: 'unfollow', handle: 'bob.dev' },
    { type: 'confirm', handle: 'bob.dev' },
    { type: 'unfollow', handle: 'carol_1' },
    { type: 'confirm', handle: 'carol_1' },
  ]);
});

test('handles direct unfollow when button transitions immediately to Follow without confirmation dialog', async () => {
  const env = createMockEnv({
    users: [{ handle: 'direct_user', directUnfollow: true }, { handle: 'modal_user' }],
  });

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 0, retryLimit: 2, scrollWaitMs: 0, enableJitter: false });
  await waitUntil(() => controller.getState().status === 'done');

  const finalState = controller.getState();
  assert.equal(finalState.stats.unfollowed, 2);
  assert.equal(finalState.stats.failed, 0);
  assert.deepEqual(env.clickLog, [
    { type: 'unfollow', handle: 'direct_user' },
    { type: 'unfollow', handle: 'modal_user' },
    { type: 'confirm', handle: 'modal_user' },
  ]);
});

test('protects accounts listed in exceptions (case, @, and URL normalized)', async () => {
  const env = createMockEnv({
    users: [
      { handle: 'best.friend' },
      { handle: 'unfollow_me_1' },
      { handle: 'vip_creator' },
      { handle: 'unfollow_me_2' },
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
    scrollWaitMs: 0,
    enableJitter: false,
    exceptions: ['@Best.Friend', 'https://www.instagram.com/VIP_Creator/?hl=en'],
  });

  await waitUntil(() => controller.getState().status === 'done');

  const finalState = controller.getState();
  assert.equal(finalState.stats.unfollowed, 2);
  assert.equal(finalState.stats.skippedExceptions, 2);
  assert.deepEqual(
    env.clickLog.filter((c) => c.type === 'confirm').map((c) => c.handle),
    ['unfollow_me_1', 'unfollow_me_2']
  );
});

test('updateExceptions adds protection live while paused before resuming', async () => {
  const env = createMockEnv({
    users: [{ handle: 'first_user' }, { handle: 'second_user' }, { handle: 'third_user' }],
  });

  let releaseSleep;
  let sleepCalls = 0;
  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => {
      sleepCalls += 1;
      if (sleepCalls === 1) {
        return new Promise((resolve) => {
          releaseSleep = resolve;
        });
      }
      return Promise.resolve();
    },
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 1, retryLimit: 2, scrollWaitMs: 0, enableJitter: false });

  await waitUntil(() => controller.getState().stats.unfollowed === 1 && typeof releaseSleep === 'function');
  controller.pause();
  releaseSleep();

  await waitUntil(() => controller.getState().status === 'paused');

  // Protect second_user while paused
  const updated = controller.updateExceptions(['@second_user']);
  assert.deepEqual(updated.exceptions, ['second_user']);

  controller.resume();
  await waitUntil(() => controller.getState().status === 'done');

  const finalState = controller.getState();
  assert.equal(finalState.stats.unfollowed, 2);
  assert.equal(finalState.stats.skippedExceptions, 1);
  assert.deepEqual(
    env.clickLog.filter((c) => c.type === 'confirm').map((c) => c.handle),
    ['first_user', 'third_user']
  );
});

test('safety guard skips unidentifiable row when exceptions are configured', async () => {
  const env = createMockEnv({
    users: [{ handle: '', hasAvatar: true }, { handle: 'alice' }],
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
    scrollWaitMs: 0,
    enableJitter: false,
    exceptions: ['protected_friend'],
  });

  await waitUntil(() => controller.getState().status === 'done');

  const finalState = controller.getState();
  assert.equal(finalState.stats.failed, 1);
  assert.equal(finalState.stats.unfollowed, 1);
  assert.deepEqual(
    env.clickLog.map((c) => c.handle),
    ['alice', 'alice']
  );
});

test('dryRun simulates unfollows without clicking buttons and respects exceptions', async () => {
  const env = createMockEnv({
    users: [{ handle: 'keep_me' }, { handle: 'sim_1' }, { handle: 'sim_2' }],
  });

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({
    delaySeconds: 1,
    retryLimit: 2,
    scrollWaitMs: 0,
    dryRun: true,
    exceptions: ['keep_me'],
  });

  await waitUntil(() => controller.getState().status === 'done');

  const finalState = controller.getState();
  assert.equal(finalState.stats.unfollowed, 2);
  assert.equal(finalState.stats.skippedExceptions, 1);
  assert.equal(env.clickLog.length, 0);
});

test('respects maxUnfollows limit', async () => {
  const env = createMockEnv({
    users: [{ handle: 'u1' }, { handle: 'u2' }, { handle: 'u3' }, { handle: 'u4' }],
  });

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({
    delaySeconds: 0,
    maxUnfollows: 2,
    retryLimit: 2,
    scrollWaitMs: 0,
    enableJitter: false,
  });

  await waitUntil(() => controller.getState().status === 'done');

  assert.equal(controller.getState().stats.unfollowed, 2);
  assert.equal(env.getRows().length, 2);
});

test('pause, resume, stop, and reset lifecycle controls work cleanly', async () => {
  const env = createMockEnv({
    users: [{ handle: 'u1' }, { handle: 'u2' }, { handle: 'u3' }],
  });

  let releaseSleep;
  let sleepCalls = 0;
  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => {
      sleepCalls += 1;
      if (sleepCalls === 1) {
        return new Promise((resolve) => {
          releaseSleep = resolve;
        });
      }
      return Promise.resolve();
    },
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 1, retryLimit: 2, scrollWaitMs: 0, enableJitter: false });
  await waitUntil(() => controller.getState().stats.unfollowed === 1 && typeof releaseSleep === 'function');

  const pRes = controller.pause();
  assert.equal(pRes.ok, true);
  assert.equal(controller.getState().status, 'paused');
  releaseSleep();
  await flushMicrotasks();

  assert.equal(controller.getState().stats.unfollowed, 1);

  const sRes = controller.stop();
  assert.equal(sRes.ok, true);
  assert.equal(controller.getState().status, 'stopped');

  const rRes = controller.reset();
  assert.equal(rRes.ok, true);
  assert.equal(controller.getState().status, 'idle');
  assert.equal(controller.getState().stats.unfollowed, 0);
});

test('scrolls inner modal container to load subsequent batches', async () => {
  let batchLoaded = false;
  const env = createMockEnv({
    users: [{ handle: 'batch1_user' }],
    onScrollBatch(_callCount, container) {
      if (!batchLoaded && container && container.scrollTop > 0) {
        batchLoaded = true;
        return [{ handle: 'batch2_user' }];
      }
      return [];
    },
  });

  assert.equal(findScrollContainer(env.followingDialog, env.doc, env.win), env.scrollContainer);

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 0, retryLimit: 3, scrollWaitMs: 0, enableJitter: false });
  await waitUntil(() => controller.getState().status === 'done');

  const finalState = controller.getState();
  assert.equal(finalState.stats.unfollowed, 2);
  assert.ok(env.scrollContainer.scrollTop > 0);
  assert.ok(env.getScrollCalls() >= 1);
  assert.deepEqual(
    env.clickLog.filter((c) => c.type === 'confirm').map((c) => c.handle),
    ['batch1_user', 'batch2_user']
  );
});

test('detects Instagram rate-limit / action-block dialog and auto-pauses to rate_limited', async () => {
  let env;
  env = createMockEnv({
    users: [
      {
        handle: 'u1',
        onConfirm() {
          env.setRateLimitDialog(
            'Try again later. We restrict certain activity to protect our community.'
          );
        },
      },
      { handle: 'u2' },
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
    scrollWaitMs: 0,
    enableJitter: false,
  });

  await waitUntil(() => controller.getState().status === 'rate_limited');
  assert.equal(detectRateLimit(env.doc, env.followingDialog), true);
  assert.equal(controller.getState().stats.unfollowed, 1);

  env.setRateLimitDialog('');
  controller.resume();
  await waitUntil(() => controller.getState().status === 'done');
  assert.equal(controller.getState().stats.unfollowed, 2);
});

test('stops automatically when Following modal is closed mid-run', async () => {
  const env = createMockEnv({
    users: [{ handle: 'u1' }, { handle: 'u2' }],
  });

  let releaseSleep;
  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () =>
      new Promise((resolve) => {
        releaseSleep = resolve;
      }),
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 0.05, retryLimit: 2, scrollWaitMs: 0, enableJitter: false });
  await waitUntil(() => controller.getState().stats.unfollowed === 1 && typeof releaseSleep === 'function');

  env.setDialogOpen(false);
  releaseSleep();

  await waitUntil(() => controller.getState().status === 'stopped');
  assert.match(controller.getState().message, /Following list was closed/i);
});

test('supports localized German button labels (Abonniert / Nicht mehr folgen)', async () => {
  const env = createMockEnv({
    dialogHeading: 'Abonniert',
    buttonLabel: 'Abonniert',
    confirmLabel: 'Nicht mehr folgen',
    followLabel: 'Folgen',
    users: [{ handle: 'freund_de' }],
  });

  const controller = createUnfollowController({
    doc: env.doc,
    win: env.win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({ delaySeconds: 0, retryLimit: 2, scrollWaitMs: 0, enableJitter: false });
  await waitUntil(() => controller.getState().status === 'done');

  assert.equal(controller.getState().stats.unfollowed, 1);
  assert.equal(extractUserInfo(null).handle, '');
  assert.deepEqual(env.clickLog, [
    { type: 'unfollow', handle: 'freund_de' },
    { type: 'confirm', handle: 'freund_de' },
  ]);
});

test('isFollowersContext and Instagram createFollowBackController follow back in Followers modal, protect exceptions, and ignore Remove buttons', async () => {
  const followed = [];
  let removeClicked = false;

  function makeFollowerRow(handle, buttonText, nextText = 'Following') {
    let label = buttonText;
    let removeBtn = null;
    const row = {
      tagName: 'DIV',
      get textContent() {
        return `@${handle} ${label}`;
      },
      querySelectorAll(sel) {
        if (sel === 'a[href]') return [{ getAttribute: () => `/${handle}/` }];
        if (sel === 'button, [role="button"]') return removeBtn ? [btn, removeBtn] : [btn];
        return [];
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
      getAttribute: () => null,
      closest(sel) {
        if (sel === 'button, [role="button"]') return btn;
        if (sel === SELECTORS.dialog) return followersDialog;
        return null;
      },
      scrollIntoView() {},
      click() {
        label = nextText;
        followed.push(handle);
      },
    };

    removeBtn = {
      isConnected: true,
      tagName: 'BUTTON',
      parentElement: row,
      textContent: 'Remove',
      getAttribute: () => null,
      closest(sel) {
        if (sel === 'button, [role="button"]') return removeBtn;
        if (sel === SELECTORS.dialog) return followersDialog;
        return null;
      },
      click() {
        removeClicked = true;
      },
    };

    return { btn, removeBtn };
  }

  const r1 = makeFollowerRow('keep_skip', 'Follow');
  const r2 = makeFollowerRow('new_friend', 'Follow back', 'Following');
  const r3 = makeFollowerRow('private_fan', 'Follow', 'Requested');

  const followersDialog = {
    isConnected: true,
    scrollHeight: 600,
    clientHeight: 600,
    matches: (s) => s === SELECTORS.dialog,
    querySelectorAll(sel) {
      if (sel === SELECTORS.heading) return [{ textContent: 'Followers' }];
      if (sel === 'button, [role="button"]') {
        return [r1.btn, r1.removeBtn, r2.btn, r2.removeBtn, r3.btn, r3.removeBtn];
      }
      return [];
    },
    querySelector: () => null,
  };

  const doc = {
    body: { scrollHeight: 1000 },
    querySelectorAll(sel) {
      if (sel === SELECTORS.dialog) return [followersDialog];
      if (sel === SELECTORS.alert) return [];
      return [];
    },
    querySelector: () => null,
  };

  const win = {
    location: { href: 'https://www.instagram.com/myaccount/followers/' },
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {},
  };

  assert.equal(isFollowersContext(win.location.href, doc, win), true);
  assert.equal(isFollowingContext(win.location.href, doc, win), false);

  const controller = createFollowBackController({
    doc,
    win,
    sleepFn: () => Promise.resolve(),
    randomFn: () => 0,
  });

  controller.start({
    exceptions: ['keep_skip'],
    delaySeconds: 0,
    retryLimit: 1,
    enableJitter: false,
    scrollWaitMs: 0,
  });
  await waitUntil(() => controller.getState().status === 'done');

  const st = controller.getState();
  assert.equal(removeClicked, false, 'Must never click Remove buttons');
  assert.equal(st.stats.skippedExceptions, 1);
  assert.equal(st.stats.followed, 2);
  assert.equal(st.stats.failed, 0);
  assert.deepEqual(followed, ['new_friend', 'private_fan']);
});

test('detects Instagram Followers modal when heading is in a plain <div>/<span> instead of h1-h3', () => {
  const plainHeadingSpan = {
    textContent: 'Followers',
    closest: (sel) => (sel === SELECTORS.dialog ? modalDialog : null),
    querySelector: () => null,
  };
  const modalDialog = {
    isConnected: true,
    querySelectorAll(sel) {
      if (sel === SELECTORS.heading) return [];
      if (sel === 'div, span') return [plainHeadingSpan];
      if (sel === 'button, [role="button"]') return [];
      return [];
    },
    querySelector: () => null,
  };
  const doc = {
    querySelectorAll: (sel) => (sel === SELECTORS.dialog ? [modalDialog] : []),
  };
  const win = {
    location: { href: 'https://www.instagram.com/myaccount/' },
  };

  assert.equal(isFollowersContext(win.location.href, doc, win), true);
  assert.equal(isFollowingContext(win.location.href, doc, win), false);
});
