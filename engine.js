(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.XUnfollowEngine = root.XUnfollowEngine || factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SELECTORS = Object.freeze({
    unfollowButton: '[data-testid$="-unfollow"]',
    confirmButton: '[data-testid="confirmationSheetConfirm"]',
    primaryColumn: '[data-testid="primaryColumn"]',
    userCell: '[data-testid="UserCell"]',
    followsYou: '[data-testid="userFollowIndicator"]',
    toast: '[data-testid="toast"]',
    progressBar: '[role="progressbar"]',
    dialog: '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-testid="sheetDialog"]',
    layers: '#layers',
    main: 'main',
    sidebar: '[data-testid="sidebarColumn"], aside, nav, [role="tablist"]',
  });

  const FOLLOWING_TEXT_RE = /^(following|unfollow|folge ich|entfolgen)$/i;
  const FOLLOWING_ARIA_RE = /^(following|unfollow|folge ich|entfolgen)\s+@/i;
  const FOLLOW_TEXT_RE = /^(follow|follow back|folgen|zurückfolgen)$/i;
  const FOLLOW_ARIA_RE = /^(follow|folgen)\s+@/i;
  const CONFIRM_TEXT_RE = /^(unfollow|entfolgen)(\s+@[A-Za-z0-9_]{1,15})?$/i;

  const RESERVED_PATHS = new Set([
    'i',
    'home',
    'explore',
    'notifications',
    'messages',
    'settings',
    'search',
    'compose',
    'bookmarks',
    'lists',
    'communities',
    'premium',
    'jobs',
    'grok',
  ]);

  const RATE_LIMIT_PATTERNS = [
    /rate\s*limit/i,
    /limit\s*exceeded/i,
    /try\s*again\s*later/i,
    /temporarily\s*restricted/i,
    /too\s*many\s*requests/i,
  ];

  const DEFAULT_CONFIG = Object.freeze({
    delaySeconds: 1.5,
    retryLimit: 10,
    maxUnfollows: 0,
    skipFollowers: false,
    whitelist: '',
    dryRun: false,
    enableJitter: true,
    scrollWaitMs: 2000,
  });

  const MAX_LOGS = 50;

  /**
   * Returns true if urlString points to a user's /following page on x.com or twitter.com.
   */
  function isFollowingPage(urlString) {
    if (typeof urlString !== 'string' || !urlString) return false;
    try {
      const parsed = new URL(urlString);
      const host = parsed.hostname.toLowerCase();
      if (host !== 'x.com' && host !== 'www.x.com' && host !== 'twitter.com' && host !== 'www.twitter.com') {
        return false;
      }
      const trimmedPath = parsed.pathname.replace(/\/+$/, '');
      const segments = trimmedPath.split('/').filter(Boolean);
      if (segments.length !== 2 || segments[1] !== 'following') {
        return false;
      }
      const handle = segments[0];
      if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
        return false;
      }
      if (RESERVED_PATHS.has(handle.toLowerCase())) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Parses comma/whitespace/semicolon-separated handles into a lowercase Set without '@'.
   */
  function parseWhitelist(rawText) {
    const result = new Set();
    if (typeof rawText !== 'string' || !rawText.trim()) {
      return result;
    }
    const tokens = rawText.split(/[\s,;]+/);
    for (const token of tokens) {
      const cleaned = token.trim().replace(/^@+/, '').toLowerCase();
      if (cleaned) {
        result.add(cleaned);
      }
    }
    return result;
  }

  function isElementVisible(el, win) {
    if (!el || el.isConnected === false) return false;
    if (el.disabled === true) return false;
    if (typeof el.getAttribute === 'function' && el.getAttribute('aria-disabled') === 'true') {
      return false;
    }
    if (win && typeof win.getComputedStyle === 'function' && el.nodeType === 1) {
      try {
        const style = win.getComputedStyle(el);
        if (style && (style.display === 'none' || style.visibility === 'hidden')) {
          return false;
        }
      } catch {
        // Ignore computed style failures.
      }
    }
    return true;
  }

  function hasProfileLinkOrHandle(el) {
    if (!el) return false;
    if (typeof el.querySelectorAll === 'function') {
      const links = el.querySelectorAll('a[href^="/"]');
      for (const link of links) {
        const href = typeof link.getAttribute === 'function' ? link.getAttribute('href') || '' : '';
        const pathOnly = href.split(/[?#]/)[0];
        const match = /^\/([A-Za-z0-9_]{1,15})$/.exec(pathOnly);
        if (match && !RESERVED_PATHS.has(match[1].toLowerCase())) {
          return true;
        }
      }
    }
    if (typeof el.textContent === 'string' && /@[A-Za-z0-9_]{1,15}/.test(el.textContent)) {
      return true;
    }
    return false;
  }

  function countFollowingButtonsIn(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return 0;
    const btns = el.querySelectorAll('button, [role="button"]');
    let count = 0;
    for (const b of btns) {
      const tid = typeof b.getAttribute === 'function' ? b.getAttribute('data-testid') || '' : '';
      const text = ((b && b.textContent) || '').trim();
      const aria = typeof b.getAttribute === 'function' ? (b.getAttribute('aria-label') || '').trim() : '';
      if (tid.endsWith('-unfollow') || FOLLOWING_TEXT_RE.test(text) || FOLLOWING_ARIA_RE.test(aria)) {
        count += 1;
      }
    }
    return count;
  }

  /**
   * Finds the enclosing user row element, supporting both data-testid="UserCell" and Tailwind rows.
   */
  function findUserRow(button) {
    if (!button) return null;
    if (typeof button.closest === 'function') {
      const cell = button.closest(SELECTORS.userCell);
      if (cell) return cell;
    }

    let current = button.parentElement || null;
    let depth = 0;
    while (current && depth < 6) {
      const tag = typeof current.tagName === 'string' ? current.tagName.toUpperCase() : '';
      if (tag === 'MAIN' || tag === 'SECTION' || tag === 'BODY' || tag === 'HTML') {
        break;
      }
      if (hasProfileLinkOrHandle(current) && countFollowingButtonsIn(current) <= 1) {
        return current;
      }
      current = current.parentElement || null;
      depth += 1;
    }
    return null;
  }

  function isExcludedContainer(el, excludeDialog) {
    if (!el || typeof el.closest !== 'function') return false;
    if (el.closest(SELECTORS.sidebar)) return true;
    if (el.closest('[role="tab"]')) return true;
    if (el.closest('header')) return true;
    if (excludeDialog && el.closest(SELECTORS.dialog)) return true;
    return false;
  }

  /**
   * Finds candidate unfollow buttons in priority order (data-testid, aria-label, Tailwind text).
   */
  function findUnfollowButtons(rootEl, doc, win) {
    const scope = rootEl || doc;
    if (!scope || typeof scope.querySelectorAll !== 'function') return [];

    const seen = new Set();
    const results = [];

    const addCandidate = (rawEl) => {
      if (!rawEl) return;
      const btn = typeof rawEl.closest === 'function' ? rawEl.closest('button, [role="button"]') || rawEl : rawEl;
      if (seen.has(btn)) return;
      if (!isElementVisible(btn, win)) return;
      seen.add(btn);
      results.push(btn);
    };

    // Priority 1: Classic [data-testid$="-unfollow"]
    const testIdButtons = scope.querySelectorAll(SELECTORS.unfollowButton);
    for (const btn of testIdButtons) {
      if (isExcludedContainer(btn, false)) continue;
      addCandidate(btn);
    }

    // Priority 2: Buttons with aria-label like "Following @handle"
    const ariaButtons = scope.querySelectorAll('button[aria-label], [role="button"][aria-label]');
    for (const btn of ariaButtons) {
      if (isExcludedContainer(btn, true)) continue;
      const aria = typeof btn.getAttribute === 'function' ? (btn.getAttribute('aria-label') || '').trim() : '';
      if (FOLLOWING_ARIA_RE.test(aria)) {
        addCandidate(btn);
      }
    }

    // Priority 3: Tailwind UI fallback matching visible "Following" text inside a user row
    const genericButtons = scope.querySelectorAll('button, [role="button"]');
    for (const btn of genericButtons) {
      if (seen.has(btn)) continue;
      if (isExcludedContainer(btn, true)) continue;
      const text = ((btn && btn.textContent) || '').trim();
      if (FOLLOWING_TEXT_RE.test(text) && findUserRow(btn)) {
        addCandidate(btn);
      }
    }

    return results;
  }

  /**
   * Extracts userId, normalized handle (without '@'), and followsYou flag from a button's row.
   */
  function extractUserInfo(button) {
    if (!button) {
      return { userId: '', handle: '', followsYou: false };
    }
    const userId = typeof button.getAttribute === 'function' ? button.getAttribute('data-testid') || '' : '';
    const cell = findUserRow(button);

    let handle = '';
    if (cell && typeof cell.querySelectorAll === 'function') {
      const links = cell.querySelectorAll('a[href^="/"]');
      for (const link of links) {
        const href = typeof link.getAttribute === 'function' ? link.getAttribute('href') || '' : '';
        const pathOnly = href.split(/[?#]/)[0];
        const match = /^\/([A-Za-z0-9_]{1,15})$/.exec(pathOnly);
        if (match && !RESERVED_PATHS.has(match[1].toLowerCase())) {
          handle = match[1].toLowerCase();
          break;
        }
      }
      if (!handle && typeof cell.textContent === 'string') {
        const textMatch = /@([A-Za-z0-9_]{1,15})/.exec(cell.textContent);
        if (textMatch) {
          handle = textMatch[1].toLowerCase();
        }
      }
    }

    if (!handle && typeof button.getAttribute === 'function') {
      const aria = button.getAttribute('aria-label') || '';
      const ariaMatch = /@([A-Za-z0-9_]{1,15})/.exec(aria);
      if (ariaMatch) {
        handle = ariaMatch[1].toLowerCase();
      }
    }

    const followsYou = Boolean(cell && typeof cell.querySelector === 'function' && cell.querySelector(SELECTORS.followsYou));
    return { userId, handle, followsYou };
  }

  /**
   * Checks visible toast notifications for X rate-limit or temporary restriction messages.
   */
  function detectRateLimit(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return false;
    const toasts = doc.querySelectorAll(SELECTORS.toast);
    for (const toast of toasts) {
      const text = (toast && toast.textContent) || '';
      if (RATE_LIMIT_PATTERNS.some((pattern) => pattern.test(text))) {
        return true;
      }
    }
    return false;
  }

  /**
   * Finds the confirmation button across data-testid, dialogs, and Tailwind #layers portals.
   */
  function findConfirmButton(doc, clickedButton, win) {
    if (!doc) return null;

    if (typeof doc.querySelector === 'function') {
      const explicit = doc.querySelector(SELECTORS.confirmButton);
      if (explicit && explicit !== clickedButton && isElementVisible(explicit, win)) {
        return explicit;
      }
    }

    if (typeof doc.querySelectorAll === 'function') {
      // Priority 2: Standard dialog / alertdialog / aria-modal / sheetDialog
      const dialogs = doc.querySelectorAll(SELECTORS.dialog);
      for (const dialog of dialogs) {
        if (!dialog || typeof dialog.querySelectorAll !== 'function') continue;
        const buttons = dialog.querySelectorAll('button, [role="button"]');
        for (const btn of buttons) {
          if (btn === clickedButton) continue;
          if (typeof btn.closest === 'function' && btn.closest(SELECTORS.userCell)) continue;
          if (!isElementVisible(btn, win)) continue;
          const text = ((btn && btn.textContent) || '').trim();
          if (CONFIRM_TEXT_RE.test(text)) {
            return btn;
          }
        }
      }

      // Priority 3a: Tailwind portal modal inside #layers
      const layerButtons = doc.querySelectorAll(`${SELECTORS.layers} button, ${SELECTORS.layers} [role="button"]`);
      for (const btn of layerButtons) {
        if (btn === clickedButton) continue;
        if (typeof btn.closest === 'function' && btn.closest(SELECTORS.userCell)) continue;
        if (!isElementVisible(btn, win)) continue;
        const text = ((btn && btn.textContent) || '').trim();
        if (CONFIRM_TEXT_RE.test(text)) {
          return btn;
        }
      }

      // Priority 3b: Portal buttons outside main and UserCell
      const allButtons = doc.querySelectorAll('button, [role="button"]');
      for (const btn of allButtons) {
        if (btn === clickedButton) continue;
        if (typeof btn.closest === 'function') {
          if (btn.closest(SELECTORS.main) || btn.closest(SELECTORS.userCell)) continue;
          if (btn.closest(SELECTORS.sidebar) || btn.closest('header')) continue;
        }
        if (!isElementVisible(btn, win)) continue;
        const text = ((btn && btn.textContent) || '').trim();
        if (CONFIRM_TEXT_RE.test(text)) {
          return btn;
        }
      }
    }

    return null;
  }

  /**
   * Checks whether a clicked unfollow button has transitioned to an unfollowed state directly.
   */
  function isButtonUnfollowed(button, cell, userId, doc) {
    if (button && typeof button.getAttribute === 'function') {
      const currentTestId = button.getAttribute('data-testid');
      if (typeof currentTestId === 'string' && currentTestId && !currentTestId.endsWith('-unfollow')) {
        return true;
      }
      const aria = (button.getAttribute('aria-label') || '').trim();
      if (aria && FOLLOW_ARIA_RE.test(aria)) {
        return true;
      }
    }

    if (button && typeof button.textContent === 'string') {
      const text = button.textContent.trim();
      if (FOLLOW_TEXT_RE.test(text)) {
        return true;
      }
    }

    if (userId && userId.endsWith('-unfollow')) {
      const followTestId = userId.slice(0, -'-unfollow'.length) + '-follow';
      const followSelector = `[data-testid="${followTestId}"]`;
      if (cell && typeof cell.querySelector === 'function' && cell.querySelector(followSelector)) {
        return true;
      }
      if (doc && typeof doc.querySelector === 'function' && doc.querySelector(followSelector)) {
        return true;
      }
    }

    if (button && button.isConnected === false) {
      const stillExistsInDoc =
        userId && doc && typeof doc.querySelector === 'function'
          ? Boolean(doc.querySelector(`[data-testid="${userId}"]`))
          : false;
      const cellHasUnfollow =
        cell && cell.isConnected !== false && typeof cell.querySelector === 'function'
          ? Boolean(cell.querySelector(SELECTORS.unfollowButton))
          : false;
      if (!stillExistsInDoc && !cellHasUnfollow) {
        return true;
      }
    }

    return false;
  }

  function formatTime() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  }

  function sanitizeConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const delay = Number(src.delaySeconds);
    const retry = Number(src.retryLimit);
    const max = Number(src.maxUnfollows);
    const scrollWait = Number(src.scrollWaitMs);
    return {
      delaySeconds: Number.isFinite(delay) && delay >= 0 ? Math.min(delay, 60) : DEFAULT_CONFIG.delaySeconds,
      retryLimit: Number.isFinite(retry) && retry >= 1 ? Math.floor(retry) : DEFAULT_CONFIG.retryLimit,
      maxUnfollows: Number.isFinite(max) && max > 0 ? Math.floor(max) : 0,
      skipFollowers: Boolean(src.skipFollowers),
      whitelist: typeof src.whitelist === 'string' ? src.whitelist : '',
      dryRun: Boolean(src.dryRun),
      enableJitter: src.enableJitter === undefined ? DEFAULT_CONFIG.enableJitter : Boolean(src.enableJitter),
      scrollWaitMs: Number.isFinite(scrollWait) && scrollWait >= 0 ? scrollWait : DEFAULT_CONFIG.scrollWaitMs,
    };
  }

  /**
   * Creates the sequential unfollow controller with injectable DOM/timer dependencies.
   */
  function createUnfollowController(deps = {}) {
    const doc = deps.doc || (typeof document !== 'undefined' ? document : null);
    const win = deps.win || (typeof window !== 'undefined' ? window : null);
    const onStateChange = typeof deps.onStateChange === 'function' ? deps.onStateChange : () => {};
    const sleepFn =
      typeof deps.sleepFn === 'function'
        ? deps.sleepFn
        : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const randomFn = typeof deps.randomFn === 'function' ? deps.randomFn : Math.random;

    let runToken = 0;
    let stopRequested = false;
    let paused = false;
    let pauseResolvers = [];

    let state = {
      status: 'idle',
      message: 'Ready on your Following page.',
      stats: {
        unfollowed: 0,
        skippedWhitelist: 0,
        skippedFollowers: 0,
        failed: 0,
      },
      config: { ...DEFAULT_CONFIG },
      logs: [],
    };

    function cloneState() {
      return {
        status: state.status,
        message: state.message,
        stats: { ...state.stats },
        config: { ...state.config },
        logs: state.logs.slice(),
      };
    }

    function emit() {
      onStateChange(cloneState());
    }

    function addLog(level, text) {
      state.logs.push({ time: formatTime(), level, text });
      if (state.logs.length > MAX_LOGS) {
        state.logs.splice(0, state.logs.length - MAX_LOGS);
      }
    }

    function wakePauseWaiters() {
      const waiters = pauseResolvers;
      pauseResolvers = [];
      for (const resolve of waiters) {
        resolve();
      }
    }

    async function waitIfPaused(token) {
      while (paused && !stopRequested && token === runToken) {
        await new Promise((resolve) => {
          pauseResolvers.push(resolve);
        });
      }
      return !stopRequested && token === runToken;
    }

    async function interruptibleSleep(ms, token) {
      if (ms <= 0) {
        return !stopRequested && token === runToken;
      }
      const step = Math.min(100, ms);
      let elapsed = 0;
      while (elapsed < ms) {
        if (stopRequested || token !== runToken) return false;
        if (paused) {
          const ok = await waitIfPaused(token);
          if (!ok) return false;
        }
        const chunk = Math.min(step, ms - elapsed);
        await sleepFn(chunk);
        elapsed += chunk;
      }
      return !stopRequested && token === runToken;
    }

    async function waitForConfirmOrUnfollowed(token, button, cell, userId, timeoutMs = 3000) {
      const interval = 100;
      let elapsed = 0;
      while (elapsed <= timeoutMs) {
        if (stopRequested || token !== runToken) return { confirmBtn: null, alreadyUnfollowed: false };
        const confirmBtn = findConfirmButton(doc, button, win);
        if (confirmBtn) return { confirmBtn, alreadyUnfollowed: false };
        if (isButtonUnfollowed(button, cell, userId, doc)) {
          return { confirmBtn: null, alreadyUnfollowed: true };
        }
        if (elapsed >= timeoutMs) break;
        await sleepFn(interval);
        elapsed += interval;
      }
      return { confirmBtn: null, alreadyUnfollowed: false };
    }

    async function waitForConfirmDismiss(token, clickedButton, timeoutMs = 2000) {
      const interval = 100;
      let elapsed = 0;
      while (elapsed < timeoutMs) {
        if (stopRequested || token !== runToken) return;
        if (!findConfirmButton(doc, clickedButton, win)) return;
        await sleepFn(interval);
        elapsed += interval;
      }
    }

    function setPausedState(status, message, logText) {
      paused = true;
      state.status = status;
      state.message = message;
      if (logText) {
        addLog('warn', logText);
      }
      emit();
    }

    function finishWith(status, message, level = 'info') {
      paused = false;
      wakePauseWaiters();
      state.status = status;
      state.message = message;
      addLog(level, message);
      emit();
    }

    function computeActionDelayMs(cfg) {
      const baseMs = Math.round(cfg.delaySeconds * 1000);
      const jitterMs = cfg.enableJitter ? Math.floor(randomFn() * 400) : 0;
      return baseMs + jitterMs;
    }

    function getScrollMetrics() {
      const docElHeight = doc && doc.documentElement && typeof doc.documentElement.scrollHeight === 'number'
        ? doc.documentElement.scrollHeight
        : 0;
      const bodyHeight = doc && doc.body && typeof doc.body.scrollHeight === 'number' ? doc.body.scrollHeight : 0;
      const maxScrollHeight = Math.max(docElHeight, bodyHeight);
      const scrollingTop = doc && doc.scrollingElement && typeof doc.scrollingElement.scrollTop === 'number'
        ? doc.scrollingElement.scrollTop
        : 0;
      const currentY = win && typeof win.scrollY === 'number' ? win.scrollY : scrollingTop;
      const viewH = (win && win.innerHeight) || 800;
      return { maxScrollHeight, currentY, viewH };
    }

    function scrollByAmount(dy) {
      if (!win && !(doc && doc.scrollingElement)) return;
      if (win && typeof win.scrollBy === 'function') {
        win.scrollBy(0, dy);
      } else if (doc && doc.scrollingElement) {
        doc.scrollingElement.scrollTop = Math.max(0, (doc.scrollingElement.scrollTop || 0) + dy);
      }
    }

    function scrollToBottom() {
      const { maxScrollHeight } = getScrollMetrics();
      if (win && typeof win.scrollTo === 'function') {
        win.scrollTo(0, maxScrollHeight);
      } else if (doc && doc.scrollingElement) {
        doc.scrollingElement.scrollTop = maxScrollHeight;
      }
      if (win && typeof win.dispatchEvent === 'function' && typeof Event === 'function') {
        try {
          win.dispatchEvent(new Event('scroll'));
        } catch {
          // Ignore synthetic scroll event errors.
        }
      }
    }

    async function performScrollRefresh(attempt, token) {
      const { maxScrollHeight, currentY, viewH } = getScrollMetrics();
      if (attempt >= 2) {
        // Nudge up slightly then back to bottom so X's infinite scroll observer re-triggers.
        scrollByAmount(-350);
        if (!(await interruptibleSleep(250, token))) return false;
        scrollToBottom();
        return true;
      }
      const step = Math.max(700, Math.round(viewH * 0.9));
      scrollByAmount(step);
      if (maxScrollHeight > 0 && currentY + step + viewH >= maxScrollHeight - 200) {
        scrollToBottom();
      }
      return true;
    }

    function getRowAdvanceHeight(cell, button, fallbackHeight) {
      const target = cell || button;
      if (target && typeof target.getBoundingClientRect === 'function') {
        try {
          const rect = target.getBoundingClientRect();
          if (rect && typeof rect.height === 'number' && rect.height > 0) {
            return Math.max(fallbackHeight, Math.round(rect.height));
          }
        } catch {
          // Ignore bounding rect failures.
        }
      }
      return fallbackHeight;
    }

    async function runLoop(token, cfg) {
      const whitelistSet = parseWhitelist(cfg.whitelist);
      const processedKeys = new Set();
      const processedElements = new WeakSet();
      let retryCount = 0;
      let spinnerWaits = 0;

      const getKey = (btn) => {
        const uid = typeof btn.getAttribute === 'function' ? btn.getAttribute('data-testid') || '' : '';
        if (uid) return uid;
        const info = extractUserInfo(btn);
        return info.handle ? `@${info.handle}` : '';
      };

      const markProcessed = (btn, key) => {
        processedElements.add(btn);
        if (key) {
          processedKeys.add(key);
        }
      };

      const isAlreadyProcessed = (btn, key) => {
        if (processedElements.has(btn)) return true;
        if (key && processedKeys.has(key)) return true;
        return false;
      };

      const findNextButton = (rootEl) => {
        const candidates = findUnfollowButtons(rootEl, doc, win);
        for (const btn of candidates) {
          const key = getKey(btn);
          if (!isAlreadyProcessed(btn, key)) {
            return btn;
          }
        }
        return null;
      };

      while (!stopRequested && token === runToken) {
        if (!(await waitIfPaused(token))) return;

        const currentUrl = win && win.location ? win.location.href : '';
        if (!isFollowingPage(currentUrl)) {
          finishWith('stopped', 'Stopped: navigated away from a Following page.', 'warn');
          return;
        }

        if (cfg.maxUnfollows > 0 && state.stats.unfollowed >= cfg.maxUnfollows) {
          finishWith('done', `Reached limit of ${cfg.maxUnfollows} unfollows.`, 'success');
          return;
        }

        const rootEl =
          (doc && (doc.querySelector(SELECTORS.primaryColumn) || doc.querySelector(SELECTORS.main))) || doc;
        const button = findNextButton(rootEl);

        if (button) {
          retryCount = 0;
          spinnerWaits = 0;

          const info = extractUserInfo(button);
          const cell = findUserRow(button);
          const key = info.userId || (info.handle ? `@${info.handle}` : '');
          const label = info.handle ? `@${info.handle}` : info.userId || 'unknown user';

          if (info.handle && whitelistSet.has(info.handle)) {
            markProcessed(button, key);
            state.stats.skippedWhitelist += 1;
            addLog('info', `Skipped ${label} (whitelisted).`);
            emit();
            scrollByAmount(getRowAdvanceHeight(cell, button, 90));
            continue;
          }

          if (cfg.skipFollowers && info.followsYou) {
            markProcessed(button, key);
            state.stats.skippedFollowers += 1;
            addLog('info', `Skipped ${label} (follows you).`);
            emit();
            scrollByAmount(getRowAdvanceHeight(cell, button, 90));
            continue;
          }

          if (cfg.dryRun) {
            markProcessed(button, key);
            state.stats.unfollowed += 1;
            state.message = `[Dry run] Simulated unfollow (${state.stats.unfollowed})...`;
            addLog('info', `[Dry run] Would unfollow ${label}.`);
            emit();
            scrollByAmount(getRowAdvanceHeight(cell, button, 90));
            const dryDelay = Math.min(computeActionDelayMs(cfg), 300);
            if (!(await interruptibleSleep(dryDelay, token))) return;
            continue;
          }

          try {
            if (typeof button.scrollIntoView === 'function') {
              button.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
          } catch {
            try {
              button.scrollIntoView(true);
            } catch {
              // Ignore scrollIntoView errors.
            }
          }

          const settleMs = Math.min(100, cfg.scrollWaitMs);
          if (settleMs > 0) {
            if (!(await interruptibleSleep(settleMs, token))) return;
          }

          if (typeof button.click === 'function') {
            button.click();
          }

          const { confirmBtn, alreadyUnfollowed } = await waitForConfirmOrUnfollowed(
            token,
            button,
            cell,
            info.userId,
            3000
          );
          if (stopRequested || token !== runToken) return;

          if (confirmBtn) {
            if (typeof confirmBtn.click === 'function') {
              confirmBtn.click();
            }
            await waitForConfirmDismiss(token, button, 2000);
            if (stopRequested || token !== runToken) return;

            markProcessed(button, key);
            state.stats.unfollowed += 1;
            state.message = `Unfollowed ${label} (${state.stats.unfollowed} total).`;
            addLog('success', `Unfollowed ${label}.`);
            emit();
          } else if (alreadyUnfollowed) {
            markProcessed(button, key);
            state.stats.unfollowed += 1;
            state.message = `Unfollowed ${label} (${state.stats.unfollowed} total).`;
            addLog('success', `Unfollowed ${label}.`);
            emit();
          } else {
            markProcessed(button, key);
            state.stats.failed += 1;
            addLog('warn', `No confirmation sheet appeared for ${label}; skipped.`);
            emit();
          }

          scrollByAmount(getRowAdvanceHeight(cell, button, 100));

          if (detectRateLimit(doc)) {
            setPausedState(
              'rate_limited',
              'Rate limit toast detected. Paused safely — wait a few minutes before resuming.',
              'Rate limit detected on page; auto-paused.'
            );
            if (!(await waitIfPaused(token))) return;
          }

          if (cfg.maxUnfollows > 0 && state.stats.unfollowed >= cfg.maxUnfollows) {
            finishWith('done', `Reached limit of ${cfg.maxUnfollows} unfollows.`, 'success');
            return;
          }

          const waitMs = computeActionDelayMs(cfg);
          if (!(await interruptibleSleep(waitMs, token))) return;
        } else {
          const prevHeight = getScrollMetrics().maxScrollHeight;
          const hasSpinner = Boolean(
            rootEl && typeof rootEl.querySelector === 'function' && rootEl.querySelector(SELECTORS.progressBar)
          );

          if (hasSpinner && spinnerWaits < 15) {
            spinnerWaits += 1;
            state.message = 'Waiting for X to load more accounts...';
            addLog('info', 'Waiting for X to load more accounts...');
            emit();
            scrollToBottom();
            if (!(await interruptibleSleep(cfg.scrollWaitMs, token))) return;
            continue;
          }

          retryCount += 1;
          if (retryCount >= cfg.retryLimit) {
            finishWith('done', 'Finished! Reload the page to check if any accounts remain.', 'success');
            return;
          }

          state.message = 'Scrolling down to load more accounts...';
          addLog('info', `Scrolling to load more accounts (check ${retryCount}/${cfg.retryLimit})...`);
          emit();

          if (!(await performScrollRefresh(retryCount, token))) return;
          if (!(await interruptibleSleep(cfg.scrollWaitMs, token))) return;

          const newHeight = getScrollMetrics().maxScrollHeight;
          if (newHeight > prevHeight) {
            retryCount = 0;
          }
        }
      }
    }

    function start(rawConfig) {
      if (state.status === 'running' || state.status === 'paused' || state.status === 'rate_limited') {
        return { ok: false, error: 'Already active.', state: cloneState() };
      }
      const currentUrl = win && win.location ? win.location.href : '';
      if (!isFollowingPage(currentUrl)) {
        return { ok: false, error: 'Open your X/Twitter Following page first.', state: cloneState() };
      }

      const cfg = sanitizeConfig(rawConfig);
      runToken += 1;
      stopRequested = false;
      paused = false;
      wakePauseWaiters();

      state = {
        status: 'running',
        message: cfg.dryRun ? 'Dry run started...' : 'Unfollowing accounts...',
        stats: {
          unfollowed: 0,
          skippedWhitelist: 0,
          skippedFollowers: 0,
          failed: 0,
        },
        config: cfg,
        logs: [],
      };
      addLog('info', cfg.dryRun ? 'Started in Dry Run mode (no accounts will be unfollowed).' : 'Started unfollowing.');
      emit();

      const token = runToken;
      void runLoop(token, cfg);
      return { ok: true, state: cloneState() };
    }

    function pause(reason) {
      if (state.status !== 'running') {
        return { ok: false, error: 'Not currently running.', state: cloneState() };
      }
      const msg = reason || 'Paused by user.';
      setPausedState('paused', msg, msg);
      return { ok: true, state: cloneState() };
    }

    function resume() {
      if (state.status !== 'paused' && state.status !== 'rate_limited') {
        return { ok: false, error: 'Not currently paused.', state: cloneState() };
      }
      paused = false;
      state.status = 'running';
      state.message = state.config.dryRun ? 'Resumed dry run...' : 'Resumed unfollowing...';
      addLog('info', 'Resumed.');
      emit();
      wakePauseWaiters();
      return { ok: true, state: cloneState() };
    }

    function stop(reason) {
      if (state.status !== 'running' && state.status !== 'paused' && state.status !== 'rate_limited') {
        return { ok: false, error: 'Nothing running to stop.', state: cloneState() };
      }
      stopRequested = true;
      paused = false;
      runToken += 1;
      const msg = reason || 'Stopped by user.';
      finishWith('stopped', msg, 'warn');
      return { ok: true, state: cloneState() };
    }

    function reset() {
      if (state.status === 'running' || state.status === 'paused' || state.status === 'rate_limited') {
        stopRequested = true;
        paused = false;
        runToken += 1;
        wakePauseWaiters();
      }
      state = {
        status: 'idle',
        message: 'Ready on your Following page.',
        stats: {
          unfollowed: 0,
          skippedWhitelist: 0,
          skippedFollowers: 0,
          failed: 0,
        },
        config: { ...state.config },
        logs: [],
      };
      emit();
      return { ok: true, state: cloneState() };
    }

    function getState() {
      return cloneState();
    }

    return {
      start,
      pause,
      resume,
      stop,
      reset,
      getState,
    };
  }

  return {
    SELECTORS,
    DEFAULT_CONFIG,
    isFollowingPage,
    parseWhitelist,
    findUserRow,
    findUnfollowButtons,
    extractUserInfo,
    detectRateLimit,
    findConfirmButton,
    isButtonUnfollowed,
    createUnfollowController,
  };
});
