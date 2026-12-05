(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.IGUnfollowEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SELECTORS = Object.freeze({
    dialog: '[role="dialog"], [role="alertdialog"], [aria-modal="true"]',
    heading: 'h1, h2, h3, [role="heading"], header',
    progressBar: '[role="progressbar"], svg[aria-label*="Loading"]',
    alert: '[role="alert"], [role="status"]',
    main: 'main',
    excludedChrome: 'header, nav, [role="tablist"], [role="tab"]',
  });

  const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;

  const FOLLOWING_HEADING_RE =
    /^(following|abonniert|gefolgt|siguiendo|abonnements|seguindo|seguiti|フォロー中|팔로잉)$/i;
  const FOLLOWERS_HEADING_RE =
    /^(followers|follower|abonnenten|seguidores|abonnés|seguaci|フォロワー|팔로워)$/i;
  const FOLLOWING_BTN_TEXT_RE =
    /^(following|abonniert|gefolgt|siguiendo|abonnements|seguindo|seguiti|フォロー中|팔로잉)$/i;
  const FOLLOW_BTN_TEXT_RE =
    /^(follow|follow back|folgen|zurückfolgen|seguir|suivre|segui|フォローする|팔로우)$/i;
  const REQUESTED_BTN_TEXT_RE =
    /^(requested|angefragt|solicitado|demandé|richiesto|リクエスト済み|요청됨)$/i;
  const CONFIRM_UNFOLLOW_TEXT_RE =
    /^(unfollow|nicht mehr folgen|entfolgen|dejar de seguir|ne plus suivre|deixar de seguir|non seguire più|フォローをやめる|팔로우 취소)$/i;

  const RESERVED_PATHS = new Set([
    'p',
    'reel',
    'reels',
    'stories',
    'explore',
    'direct',
    'accounts',
    'about',
    'legal',
    'developer',
    'api',
    'static',
    'following',
    'followers',
    'tagged',
    'saved',
    'channel',
    'tv',
    'create',
    'graphql',
    'session',
    'challenge',
  ]);

  const RATE_LIMIT_PATTERNS = [
    /try\s+again\s+later/i,
    /we\s+restrict\s+certain\s+activity/i,
    /we\s+limit\s+how\s+often/i,
    /action\s+blocked/i,
    /wait\s+a\s+few\s+minutes/i,
    /temporarily\s+(blocked|restricted)/i,
    /rate\s*limit/i,
    /too\s*many\s*requests/i,
    /versuche\s+es\s+später\s+noch\s+einmal/i,
    /schränken\s+bestimmte\s+aktivitäten\s+ein/i,
  ];

  const DEFAULT_CONFIG = Object.freeze({
    delaySeconds: 3.0,
    retryLimit: 10,
    maxUnfollows: 0,
    exceptions: [],
    dryRun: false,
    enableJitter: true,
    scrollWaitMs: 2000,
  });

  const DEFAULT_FOLLOW_CONFIG = Object.freeze({
    delaySeconds: 3.0,
    retryLimit: 10,
    maxFollows: 0,
    exceptions: [],
    dryRun: false,
    enableJitter: true,
    scrollWaitMs: 2000,
  });

  const MAX_LOGS = 50;

  function isInstagramHost(hostname) {
    if (typeof hostname !== 'string') return false;
    const host = hostname.toLowerCase();
    return host === 'instagram.com' || host === 'www.instagram.com' || host === 'm.instagram.com';
  }

  function isInstagramHostUrl(urlString) {
    if (typeof urlString !== 'string' || !urlString) return false;
    try {
      const parsed = new URL(urlString);
      return isInstagramHost(parsed.hostname);
    } catch {
      return false;
    }
  }

  function isValidUsernameToken(token) {
    if (typeof token !== 'string' || !token) return false;
    if (!USERNAME_RE.test(token)) return false;
    if (RESERVED_PATHS.has(token.toLowerCase())) return false;
    // Instagram usernames cannot consist purely of dots or start/end with invalid slashes (handled before).
    if (/^\.+$/.test(token)) return false;
    return true;
  }

  /**
   * Normalizes a handle (@user, user, or instagram.com/user/) to lowercase username without '@'.
   * Returns '' if invalid or reserved.
   */
  function parseInstagramUsername(raw) {
    if (typeof raw !== 'string') return '';
    let trimmed = raw.trim();
    if (!trimmed) return '';

    const looksLikeUrl =
      /^https?:\/\//i.test(trimmed) ||
      /^(www\.|m\.)?instagram\.com(\/|$)/i.test(trimmed);

    if (looksLikeUrl) {
      const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      try {
        const parsed = new URL(withScheme);
        if (!isInstagramHost(parsed.hostname)) return '';
        const segments = parsed.pathname.split('/').filter(Boolean);
        if (segments.length === 0) return '';
        if (
          segments.length === 1 ||
          (segments.length === 2 &&
            (segments[1].toLowerCase() === 'following' || segments[1].toLowerCase() === 'followers'))
        ) {
          const candidate = segments[0].replace(/^@+/, '').toLowerCase();
          return isValidUsernameToken(candidate) ? candidate : '';
        }
        return '';
      } catch {
        return '';
      }
    }

    if (trimmed.includes('://')) {
      return '';
    }

    const candidate = trimmed.replace(/^@+/, '').replace(/\/+$/, '').toLowerCase();
    if (candidate.includes('/')) {
      return '';
    }
    return isValidUsernameToken(candidate) ? candidate : '';
  }

  /**
   * Parses an array or delimited string of usernames/URLs into a deduplicated lowercase array.
   */
  function parseExceptionList(input) {
    const tokens = Array.isArray(input)
      ? input.flatMap((item) => (typeof item === 'string' ? item.split(/[\s,;]+/) : []))
      : typeof input === 'string'
        ? input.split(/[\s,;]+/)
        : [];

    const seen = new Set();
    const result = [];
    for (const token of tokens) {
      const normalized = parseInstagramUsername(token);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    }
    return result;
  }

  /**
   * Parses an array or delimited string of exceptions into a lowercase Set of usernames.
   */
  function parseExceptions(input) {
    return new Set(parseExceptionList(input));
  }

  function isFollowingUrl(urlString) {
    if (typeof urlString !== 'string' || !urlString) return false;
    try {
      const parsed = new URL(urlString);
      if (!isInstagramHost(parsed.hostname)) return false;
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments.length !== 2 || segments[1].toLowerCase() !== 'following') {
        return false;
      }
      return isValidUsernameToken(segments[0]);
    } catch {
      return false;
    }
  }

  function isFollowersUrl(urlString) {
    if (typeof urlString !== 'string' || !urlString) return false;
    try {
      const parsed = new URL(urlString);
      if (!isInstagramHost(parsed.hostname)) return false;
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments.length !== 2 || segments[1].toLowerCase() !== 'followers') {
        return false;
      }
      return isValidUsernameToken(segments[0]);
    } catch {
      return false;
    }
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
        // Ignore computed style errors.
      }
    }
    return true;
  }

  function isRateLimitElement(el) {
    if (!el || typeof el.textContent !== 'string') return false;
    const text = el.textContent.trim();
    if (!text) return false;
    return RATE_LIMIT_PATTERNS.some((pattern) => pattern.test(text));
  }

  function getDirectDialogHeadingMatch(dialog, regex) {
    if (!dialog || typeof dialog.querySelectorAll !== 'function') return false;
    const isDirectNode = (el) => {
      if (typeof el.closest === 'function') {
        const closestDialog = el.closest(SELECTORS.dialog);
        if (closestDialog && closestDialog !== dialog) {
          return false;
        }
      }
      return true;
    };

    const headings = dialog.querySelectorAll(SELECTORS.heading);
    for (const h of headings) {
      if (!isDirectNode(h)) continue;
      const text = ((h && h.textContent) || '').trim();
      if (regex.test(text)) {
        return true;
      }
    }

    // Fallback: Instagram often renders modal titles in plain <div> or <span> elements.
    const textNodes = dialog.querySelectorAll('div, span');
    const limit = Math.min(textNodes.length, 60);
    for (let i = 0; i < limit; i += 1) {
      const node = textNodes[i];
      if (!node || !isDirectNode(node)) continue;
      if (typeof node.closest === 'function' && node.closest('button, [role="button"], a')) continue;
      if (typeof node.querySelector === 'function' && node.querySelector('button, [role="button"], a')) continue;
      const text = ((node && node.textContent) || '').trim();
      if (regex.test(text)) {
        return true;
      }
    }
    return false;
  }

  function isConfirmationDialog(dialog, win) {
    if (!dialog || typeof dialog.querySelectorAll !== 'function') return false;
    if (getDirectDialogHeadingMatch(dialog, FOLLOWING_HEADING_RE)) {
      return false;
    }
    if (getDirectDialogHeadingMatch(dialog, FOLLOWERS_HEADING_RE)) {
      return false;
    }
    const buttons = dialog.querySelectorAll('button, [role="button"]');
    for (const btn of buttons) {
      if (typeof btn.closest === 'function') {
        const closestDialog = btn.closest(SELECTORS.dialog);
        if (closestDialog && closestDialog !== dialog) continue;
      }
      if (!isElementVisible(btn, win)) continue;
      const text = ((btn && btn.textContent) || '').trim();
      if (CONFIRM_UNFOLLOW_TEXT_RE.test(text)) {
        return true;
      }
    }
    return false;
  }

  function extractProfileUsernameFromHref(href) {
    if (typeof href !== 'string' || !href) return '';
    let pathOnly = href.split(/[?#]/)[0];
    if (/^https?:\/\//i.test(pathOnly)) {
      try {
        const parsed = new URL(pathOnly);
        if (!isInstagramHost(parsed.hostname)) return '';
        pathOnly = parsed.pathname;
      } catch {
        return '';
      }
    }
    if (!pathOnly.startsWith('/')) return '';
    const segments = pathOnly.split('/').filter(Boolean);
    if (segments.length !== 1) return '';
    const candidate = segments[0].toLowerCase();
    return isValidUsernameToken(candidate) ? candidate : '';
  }

  function dialogLooksLikeUserList(dialog) {
    if (!dialog || typeof dialog.querySelectorAll !== 'function') return false;
    const links = dialog.querySelectorAll('a[href]');
    for (const link of links) {
      const href = typeof link.getAttribute === 'function' ? link.getAttribute('href') || '' : '';
      if (extractProfileUsernameFromHref(href)) {
        return true;
      }
    }
    const buttons = dialog.querySelectorAll('button, [role="button"]');
    for (const btn of buttons) {
      const text = ((btn && btn.textContent) || '').trim();
      if (FOLLOWING_BTN_TEXT_RE.test(text) || FOLLOW_BTN_TEXT_RE.test(text)) {
        return true;
      }
    }
    return false;
  }

  function findUserListDialog(doc, urlString, win, opts) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;
    const dialogs = doc.querySelectorAll(SELECTORS.dialog);
    for (const dialog of dialogs) {
      if (!isElementVisible(dialog, win)) continue;
      if (isConfirmationDialog(dialog, win)) continue;
      if (isRateLimitElement(dialog)) continue;
      if (getDirectDialogHeadingMatch(dialog, opts.rejectHeadingRe)) continue;

      if (getDirectDialogHeadingMatch(dialog, opts.acceptHeadingRe)) {
        return dialog;
      }

      if (opts.urlCheck(urlString) && dialogLooksLikeUserList(dialog)) {
        return dialog;
      }
    }
    return null;
  }

  function findFollowingDialog(doc, urlString, win) {
    return findUserListDialog(doc, urlString, win, {
      acceptHeadingRe: FOLLOWING_HEADING_RE,
      rejectHeadingRe: FOLLOWERS_HEADING_RE,
      urlCheck: isFollowingUrl,
    });
  }

  function findFollowersDialog(doc, urlString, win) {
    return findUserListDialog(doc, urlString, win, {
      acceptHeadingRe: FOLLOWERS_HEADING_RE,
      rejectHeadingRe: FOLLOWING_HEADING_RE,
      urlCheck: isFollowersUrl,
    });
  }

  function hasDialogHeading(doc, headingRe, win) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return false;
    const dialogs = doc.querySelectorAll(SELECTORS.dialog);
    for (const dialog of dialogs) {
      if (!isElementVisible(dialog, win)) continue;
      if (getDirectDialogHeadingMatch(dialog, headingRe)) {
        return true;
      }
    }
    return false;
  }

  function hasFollowersDialog(doc, win) {
    return hasDialogHeading(doc, FOLLOWERS_HEADING_RE, win);
  }

  function isFollowingContext(urlString, doc, win) {
    if (!isInstagramHostUrl(urlString)) return false;
    if (isFollowersUrl(urlString)) return false;
    if (findFollowingDialog(doc, urlString, win)) return true;
    if (isFollowingUrl(urlString) && !hasFollowersDialog(doc, win)) return true;
    return false;
  }

  function isFollowersContext(urlString, doc, win) {
    if (!isInstagramHostUrl(urlString)) return false;
    if (isFollowingUrl(urlString)) return false;
    if (findFollowersDialog(doc, urlString, win)) return true;
    if (isFollowersUrl(urlString) && !hasDialogHeading(doc, FOLLOWING_HEADING_RE, win)) return true;
    return false;
  }

  function findScrollContainer(followingDialog, doc, win) {
    if (!followingDialog || typeof followingDialog.querySelectorAll !== 'function') {
      return null;
    }

    const candidates = followingDialog.querySelectorAll('div, ul, section');
    let overflowScrollMatch = null;
    let genericScrollMatch = null;

    for (const el of candidates) {
      if (!el || typeof el.scrollHeight !== 'number' || typeof el.clientHeight !== 'number') {
        continue;
      }
      if (typeof el.closest === 'function') {
        const closestDialog = el.closest(SELECTORS.dialog);
        if (closestDialog && closestDialog !== followingDialog) continue;
      }
      if (el.scrollHeight <= el.clientHeight || el.clientHeight <= 0) {
        continue;
      }

      let overflowY = '';
      if (win && typeof win.getComputedStyle === 'function') {
        try {
          const style = win.getComputedStyle(el);
          overflowY = style && typeof style.overflowY === 'string' ? style.overflowY.toLowerCase() : '';
        } catch {
          overflowY = '';
        }
      }

      const isOverflowScrollable =
        overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
      const hasListContent = dialogLooksLikeUserList(el);

      if (isOverflowScrollable) {
        if (!overflowScrollMatch || hasListContent) {
          overflowScrollMatch = el;
          if (hasListContent) break;
        }
      } else if (typeof el.scrollTop === 'number' && hasListContent && !genericScrollMatch) {
        genericScrollMatch = el;
      }
    }

    if (overflowScrollMatch) return overflowScrollMatch;
    if (genericScrollMatch) return genericScrollMatch;

    if (
      typeof followingDialog.scrollHeight === 'number' &&
      typeof followingDialog.clientHeight === 'number' &&
      followingDialog.scrollHeight > followingDialog.clientHeight
    ) {
      return followingDialog;
    }

    return null;
  }

  function hasProfileLink(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return false;
    const links = el.querySelectorAll('a[href]');
    for (const link of links) {
      const href = typeof link.getAttribute === 'function' ? link.getAttribute('href') || '' : '';
      if (extractProfileUsernameFromHref(href)) {
        return true;
      }
    }
    return false;
  }

  function hasProfileAvatar(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return false;
    const imgs = el.querySelectorAll('img[alt]');
    for (const img of imgs) {
      const alt = typeof img.getAttribute === 'function' ? (img.getAttribute('alt') || '').trim() : '';
      if (alt) {
        return true;
      }
    }
    return false;
  }

  function countUserActionButtonsIn(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return 0;
    const btns = el.querySelectorAll('button, [role="button"]');
    let count = 0;
    for (const btn of btns) {
      const text = ((btn && btn.textContent) || '').trim();
      if (FOLLOWING_BTN_TEXT_RE.test(text) || FOLLOW_BTN_TEXT_RE.test(text)) {
        count += 1;
      }
    }
    return count;
  }

  function findUserRow(button, scope) {
    if (!button) return null;
    let current = button.parentElement || null;
    let depth = 0;
    while (current && depth < 7) {
      if (scope && current === scope) break;
      const tag = typeof current.tagName === 'string' ? current.tagName.toUpperCase() : '';
      if (tag === 'MAIN' || tag === 'BODY' || tag === 'HTML') {
        break;
      }
      if (typeof current.matches === 'function' && current.matches(SELECTORS.dialog)) {
        break;
      }
      if ((hasProfileLink(current) || hasProfileAvatar(current)) && countUserActionButtonsIn(current) <= 1) {
        return current;
      }
      current = current.parentElement || null;
      depth += 1;
    }
    return null;
  }

  function isExcludedButton(btn, scope) {
    if (!btn || typeof btn.closest !== 'function') return false;
    if (btn.closest(SELECTORS.excludedChrome)) return true;

    const closestDialog = btn.closest(SELECTORS.dialog);
    if (scope && typeof scope.matches === 'function' && scope.matches(SELECTORS.dialog)) {
      if (closestDialog && closestDialog !== scope) return true;
    } else if (closestDialog && closestDialog !== scope) {
      return true;
    }
    return false;
  }

  function findActionButtons(scope, doc, win, textRe) {
    const target = scope || doc;
    if (!target || typeof target.querySelectorAll !== 'function') return [];

    const seen = new Set();
    const results = [];
    const buttons = target.querySelectorAll('button, [role="button"]');

    for (const rawBtn of buttons) {
      const btn =
        typeof rawBtn.closest === 'function' ? rawBtn.closest('button, [role="button"]') || rawBtn : rawBtn;
      if (seen.has(btn)) continue;
      if (isExcludedButton(btn, target)) continue;
      if (!isElementVisible(btn, win)) continue;

      const text = ((btn && btn.textContent) || '').trim();
      if (!textRe.test(text)) continue;

      if (findUserRow(btn, target)) {
        seen.add(btn);
        results.push(btn);
      }
    }

    return results;
  }

  function findUnfollowButtons(scope, doc, win) {
    return findActionButtons(scope, doc, win, FOLLOWING_BTN_TEXT_RE);
  }

  function findFollowButtons(scope, win) {
    return findActionButtons(scope, null, win, FOLLOW_BTN_TEXT_RE);
  }

  function extractUserInfo(button, scope) {
    if (!button) {
      return { handle: '' };
    }
    const row = findUserRow(button, scope);
    let handle = '';

    if (row && typeof row.querySelectorAll === 'function') {
      const links = row.querySelectorAll('a[href]');
      for (const link of links) {
        const href = typeof link.getAttribute === 'function' ? link.getAttribute('href') || '' : '';
        const extracted = extractProfileUsernameFromHref(href);
        if (extracted) {
          handle = extracted;
          break;
        }
      }
      if (!handle && typeof row.textContent === 'string') {
        const match = /@([A-Za-z0-9._]{1,30})/.exec(row.textContent);
        if (match && isValidUsernameToken(match[1])) {
          handle = match[1].toLowerCase();
        }
      }
    }

    if (!handle && typeof button.getAttribute === 'function') {
      const aria = button.getAttribute('aria-label') || '';
      const ariaMatch = /@([A-Za-z0-9._]{1,30})/.exec(aria);
      if (ariaMatch && isValidUsernameToken(ariaMatch[1])) {
        handle = ariaMatch[1].toLowerCase();
      }
    }

    return { handle };
  }

  function findConfirmButton(doc, clickedButton, followingDialog, win) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;

    // Priority 1: Visible button inside any confirmation dialog distinct from the Following dialog.
    const dialogs = doc.querySelectorAll(SELECTORS.dialog);
    for (const dialog of dialogs) {
      if (followingDialog && dialog === followingDialog) continue;
      if (!isElementVisible(dialog, win)) continue;
      if (getDirectDialogHeadingMatch(dialog, FOLLOWING_HEADING_RE)) continue;
      if (getDirectDialogHeadingMatch(dialog, FOLLOWERS_HEADING_RE)) continue;
      if (typeof dialog.querySelectorAll !== 'function') continue;

      const buttons = dialog.querySelectorAll('button, [role="button"]');
      for (const btn of buttons) {
        if (btn === clickedButton) continue;
        if (!isElementVisible(btn, win)) continue;
        const text = ((btn && btn.textContent) || '').trim();
        if (CONFIRM_UNFOLLOW_TEXT_RE.test(text)) {
          return btn;
        }
      }
    }

    // Priority 2: Fallback portal buttons outside main, header, nav, and followingDialog.
    const allButtons = doc.querySelectorAll('button, [role="button"]');
    for (const btn of allButtons) {
      if (btn === clickedButton) continue;
      if (typeof btn.closest === 'function') {
        if (btn.closest(SELECTORS.main) || btn.closest('header') || btn.closest('nav')) continue;
        if (followingDialog && btn.closest(SELECTORS.dialog) === followingDialog) continue;
      }
      if (!isElementVisible(btn, win)) continue;
      const text = ((btn && btn.textContent) || '').trim();
      if (CONFIRM_UNFOLLOW_TEXT_RE.test(text)) {
        return btn;
      }
    }

    return null;
  }

  function isButtonUnfollowed(button, row, _handle, _scope) {
    if (button && typeof button.textContent === 'string') {
      const text = button.textContent.trim();
      if (FOLLOW_BTN_TEXT_RE.test(text)) {
        return true;
      }
    }

    if (button && button.isConnected === false) {
      const rowHasFollowing =
        row && row.isConnected !== false && typeof row.querySelectorAll === 'function'
          ? Array.from(row.querySelectorAll('button, [role="button"]')).some((b) =>
              FOLLOWING_BTN_TEXT_RE.test(((b && b.textContent) || '').trim())
            )
          : false;
      if (!rowHasFollowing) {
        return true;
      }
    }

    return false;
  }

  function isButtonFollowed(button, row) {
    if (button && typeof button.textContent === 'string') {
      const text = button.textContent.trim();
      if (FOLLOWING_BTN_TEXT_RE.test(text) || REQUESTED_BTN_TEXT_RE.test(text)) {
        return true;
      }
    }

    if (button && button.isConnected === false) {
      const rowHasFollowed =
        row && row.isConnected !== false && typeof row.querySelectorAll === 'function'
          ? Array.from(row.querySelectorAll('button, [role="button"]')).some((b) => {
              const t = ((b && b.textContent) || '').trim();
              return FOLLOWING_BTN_TEXT_RE.test(t) || REQUESTED_BTN_TEXT_RE.test(t);
            })
          : false;
      if (rowHasFollowed || !row || row.isConnected === false) {
        return true;
      }
    }

    return false;
  }

  function detectRateLimit(doc, followingDialog) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return false;

    const dialogs = doc.querySelectorAll(SELECTORS.dialog);
    for (const dialog of dialogs) {
      if (followingDialog && dialog === followingDialog) continue;
      if (isRateLimitElement(dialog)) {
        return true;
      }
    }

    const alerts = doc.querySelectorAll(SELECTORS.alert);
    for (const alertEl of alerts) {
      if (isRateLimitElement(alertEl)) {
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

  function sanitizeBaseConfig(raw, defaults) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const delay = Number(src.delaySeconds);
    const retry = Number(src.retryLimit);
    const scrollWait = Number(src.scrollWaitMs);
    return {
      delaySeconds: Number.isFinite(delay) && delay >= 0 ? Math.min(delay, 60) : defaults.delaySeconds,
      retryLimit: Number.isFinite(retry) && retry >= 1 ? Math.floor(retry) : defaults.retryLimit,
      exceptions: parseExceptionList(src.exceptions),
      dryRun: Boolean(src.dryRun),
      enableJitter: src.enableJitter === undefined ? defaults.enableJitter : Boolean(src.enableJitter),
      scrollWaitMs: Number.isFinite(scrollWait) && scrollWait >= 0 ? scrollWait : defaults.scrollWaitMs,
    };
  }

  function sanitizeConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const max = Number(src.maxUnfollows);
    return {
      ...sanitizeBaseConfig(src, DEFAULT_CONFIG),
      maxUnfollows: Number.isFinite(max) && max > 0 ? Math.floor(max) : 0,
    };
  }

  function sanitizeFollowConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const max = Number(src.maxFollows);
    return {
      ...sanitizeBaseConfig(src, DEFAULT_FOLLOW_CONFIG),
      maxFollows: Number.isFinite(max) && max > 0 ? Math.floor(max) : 0,
    };
  }

  /**
   * Shared sequential Instagram loop/lifecycle controller for Unfollow and Follow Back modes.
   */
  function createIGLoopController(deps = {}, spec) {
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
    let exceptionSet = new Set();

    let state = {
      status: 'idle',
      message: spec.readyMessage,
      stats: { ...spec.initialStats },
      config: { ...spec.defaultConfig, exceptions: [] },
      logs: [],
    };

    function cloneState() {
      return {
        status: state.status,
        message: state.message,
        stats: { ...state.stats },
        config: {
          ...state.config,
          exceptions: state.config.exceptions.slice(),
        },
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

    async function pollUntil(token, timeoutMs, intervalMs, probe) {
      let elapsed = 0;
      while (elapsed <= timeoutMs) {
        if (stopRequested || token !== runToken) return { aborted: true, result: null };
        const result = probe(elapsed);
        if (result !== null && result !== undefined && result !== false) {
          return { aborted: false, result };
        }
        if (elapsed >= timeoutMs) break;
        await sleepFn(intervalMs);
        elapsed += intervalMs;
      }
      return { aborted: false, result: null };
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
      const jitterMs = cfg.enableJitter ? Math.floor(randomFn() * 1000) : 0;
      return baseMs + jitterMs;
    }

    function dispatchScrollEvent(target) {
      if (!target || typeof target.dispatchEvent !== 'function' || typeof Event !== 'function') return;
      try {
        target.dispatchEvent(new Event('scroll'));
      } catch {
        // Ignore synthetic scroll event errors.
      }
    }

    function getScrollMetrics(scrollContainer) {
      if (scrollContainer) {
        const maxScrollHeight =
          typeof scrollContainer.scrollHeight === 'number' ? scrollContainer.scrollHeight : 0;
        const currentY =
          typeof scrollContainer.scrollTop === 'number' ? scrollContainer.scrollTop : 0;
        const viewH =
          typeof scrollContainer.clientHeight === 'number' && scrollContainer.clientHeight > 0
            ? scrollContainer.clientHeight
            : 500;
        return { maxScrollHeight, currentY, viewH };
      }

      const docElHeight =
        doc && doc.documentElement && typeof doc.documentElement.scrollHeight === 'number'
          ? doc.documentElement.scrollHeight
          : 0;
      const bodyHeight = doc && doc.body && typeof doc.body.scrollHeight === 'number' ? doc.body.scrollHeight : 0;
      const maxScrollHeight = Math.max(docElHeight, bodyHeight);
      const scrollingTop =
        doc && doc.scrollingElement && typeof doc.scrollingElement.scrollTop === 'number'
          ? doc.scrollingElement.scrollTop
          : 0;
      const currentY = win && typeof win.scrollY === 'number' ? win.scrollY : scrollingTop;
      const viewH = (win && win.innerHeight) || 800;
      return { maxScrollHeight, currentY, viewH };
    }

    function scrollContainerBy(scrollContainer, dy) {
      if (scrollContainer) {
        if (typeof scrollContainer.scrollBy === 'function') {
          scrollContainer.scrollBy(0, dy);
        } else if (typeof scrollContainer.scrollTop === 'number') {
          scrollContainer.scrollTop = Math.max(0, scrollContainer.scrollTop + dy);
        }
        dispatchScrollEvent(scrollContainer);
        return;
      }

      if (win && typeof win.scrollBy === 'function') {
        win.scrollBy(0, dy);
      } else if (doc && doc.scrollingElement) {
        doc.scrollingElement.scrollTop = Math.max(0, (doc.scrollingElement.scrollTop || 0) + dy);
      }
      dispatchScrollEvent(win);
    }

    function scrollContainerToBottom(scrollContainer) {
      const { maxScrollHeight } = getScrollMetrics(scrollContainer);
      if (scrollContainer) {
        if (typeof scrollContainer.scrollTo === 'function') {
          scrollContainer.scrollTo(0, maxScrollHeight);
        } else {
          scrollContainer.scrollTop = maxScrollHeight;
        }
        dispatchScrollEvent(scrollContainer);
        return;
      }

      if (win && typeof win.scrollTo === 'function') {
        win.scrollTo(0, maxScrollHeight);
      } else if (doc && doc.scrollingElement) {
        doc.scrollingElement.scrollTop = maxScrollHeight;
      }
      dispatchScrollEvent(win);
    }

    async function performScrollRefresh(scrollContainer, attempt, token) {
      const { maxScrollHeight, currentY, viewH } = getScrollMetrics(scrollContainer);
      if (attempt >= 2) {
        scrollContainerBy(scrollContainer, -300);
        if (!(await interruptibleSleep(250, token))) return false;
        scrollContainerToBottom(scrollContainer);
        return true;
      }
      const step = Math.max(400, Math.round(viewH * 0.85));
      scrollContainerBy(scrollContainer, step);
      if (maxScrollHeight > 0 && currentY + step + viewH >= maxScrollHeight - 150) {
        scrollContainerToBottom(scrollContainer);
      }
      return true;
    }

    function getRowAdvanceHeight(row, button, fallbackHeight) {
      const target = row || button;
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

    function scrollTargetIntoView(target) {
      try {
        if (target && typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
      } catch {
        try {
          target.scrollIntoView(true);
        } catch {
          // Ignore scrollIntoView errors.
        }
      }
    }

    async function runLoop(token, cfg) {
      const processedKeys = new Set();
      const processedElements = new WeakSet();
      let retryCount = 0;
      let spinnerWaits = 0;

      const getKey = (btn, scope) => {
        const info = extractUserInfo(btn, scope);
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

      const ctx = {
        doc,
        win,
        token,
        cfg,
        state,
        emit,
        addLog,
        getKey,
        markProcessed,
        isAlreadyProcessed,
        hasException: (handle) => Boolean(handle && exceptionSet.has(handle)),
        hasAnyExceptions: () => exceptionSet.size > 0,
        scrollContainerBy,
        getRowAdvanceHeight,
        scrollTargetIntoView,
        interruptibleSleep,
        pollUntil,
        computeActionDelayMs,
        isStopped: () => stopRequested || token !== runToken,
        checkRateLimit: async (listDialog) => {
          if (detectRateLimit(doc, listDialog)) {
            setPausedState(
              'rate_limited',
              'Instagram rate limit or action block detected. Paused safely — wait before resuming.',
              'Rate limit detected on page; auto-paused.'
            );
            return waitIfPaused(token);
          }
          return true;
        },
      };

      while (!stopRequested && token === runToken) {
        if (!(await waitIfPaused(token))) return;

        const currentUrl = win && win.location ? win.location.href : '';
        if (!spec.isValidContext(currentUrl, doc, win)) {
          finishWith('stopped', spec.contextLostMsg, 'warn');
          return;
        }

        if (spec.isLimitReached(state.stats, cfg)) {
          finishWith('done', spec.limitReachedMsg(cfg), 'success');
          return;
        }

        const listDialog = spec.findListDialog(doc, currentUrl, win);
        const scope =
          listDialog || (doc && typeof doc.querySelector === 'function' && doc.querySelector(SELECTORS.main)) || doc;
        const scrollContainer = findScrollContainer(listDialog, doc, win);

        const outcome = await spec.processNext(scope, listDialog, scrollContainer, ctx);

        if (outcome === 'aborted' || stopRequested || token !== runToken) {
          return;
        }

        if (outcome === 'limit') {
          finishWith('done', spec.limitReachedMsg(cfg), 'success');
          return;
        }

        if (outcome === 'processed') {
          retryCount = 0;
          spinnerWaits = 0;
          if (spec.isLimitReached(state.stats, cfg)) {
            finishWith('done', spec.limitReachedMsg(cfg), 'success');
            return;
          }
          continue;
        }

        const prevHeight = getScrollMetrics(scrollContainer).maxScrollHeight;
        const hasSpinner = Boolean(
          scope && typeof scope.querySelector === 'function' && scope.querySelector(SELECTORS.progressBar)
        );

        if (hasSpinner && spinnerWaits < 15) {
          spinnerWaits += 1;
          state.message = 'Waiting for Instagram to load more accounts...';
          addLog('info', 'Waiting for Instagram to load more accounts...');
          emit();
          scrollContainerToBottom(scrollContainer);
          if (!(await interruptibleSleep(cfg.scrollWaitMs, token))) return;
          continue;
        }

        retryCount += 1;
        if (retryCount >= cfg.retryLimit) {
          finishWith('done', spec.doneMessage, 'success');
          return;
        }

        state.message = 'Scrolling down to load more accounts...';
        addLog('info', `Scrolling to load more accounts (check ${retryCount}/${cfg.retryLimit})...`);
        emit();

        if (!(await performScrollRefresh(scrollContainer, retryCount, token))) return;
        if (!(await interruptibleSleep(cfg.scrollWaitMs, token))) return;

        const newHeight = getScrollMetrics(scrollContainer).maxScrollHeight;
        if (newHeight > prevHeight) {
          retryCount = 0;
        }
      }
    }

    function start(rawConfig) {
      if (state.status === 'running' || state.status === 'paused' || state.status === 'rate_limited') {
        return { ok: false, error: 'Already active.', state: cloneState() };
      }
      const currentUrl = win && win.location ? win.location.href : '';
      if (!spec.isValidContext(currentUrl, doc, win)) {
        return { ok: false, error: spec.invalidContextError, state: cloneState() };
      }

      const cfg = spec.sanitizeConfig(rawConfig);
      exceptionSet = new Set(cfg.exceptions);

      runToken += 1;
      stopRequested = false;
      paused = false;
      wakePauseWaiters();

      state = {
        status: 'running',
        message: cfg.dryRun ? spec.dryRunStartMessage : spec.startMessage,
        stats: { ...spec.initialStats },
        config: cfg,
        logs: [],
      };
      addLog('info', cfg.dryRun ? spec.dryRunLog : spec.startLog);
      if (cfg.exceptions.length > 0) {
        addLog('info', spec.exceptionsActiveLog(cfg.exceptions.length));
      }
      emit();

      const token = runToken;
      void runLoop(token, cfg);
      return { ok: true, state: cloneState() };
    }

    function updateExceptions(nextExceptions) {
      const list = parseExceptionList(nextExceptions);
      exceptionSet = new Set(list);
      state.config.exceptions = list;
      if (state.status === 'running' || state.status === 'paused' || state.status === 'rate_limited') {
        addLog('info', `Updated exceptions (${list.length} protected).`);
      }
      emit();
      return { ok: true, exceptions: list.slice(), state: cloneState() };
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
      state.message = state.config.dryRun ? spec.dryRunResumeMessage : spec.resumeMessage;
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
        message: spec.readyMessage,
        stats: { ...spec.initialStats },
        config: {
          ...state.config,
          exceptions: state.config.exceptions.slice(),
        },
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
      updateExceptions,
      getState,
    };
  }

  /**
   * Creates the sequential Instagram unfollow controller with injectable DOM/timer dependencies.
   */
  function createUnfollowController(deps = {}) {
    return createIGLoopController(deps, {
      readyMessage: 'Ready on your Following list.',
      invalidContextError: 'Open your Instagram Following list first.',
      contextLostMsg: 'Stopped: Following list was closed or page changed.',
      startMessage: 'Unfollowing accounts...',
      dryRunStartMessage: 'Dry run started...',
      startLog: 'Started unfollowing.',
      dryRunLog: 'Started in Dry Run mode (no accounts will be unfollowed).',
      exceptionsActiveLog: (n) => `Protecting ${n} exception(s).`,
      resumeMessage: 'Resumed unfollowing...',
      dryRunResumeMessage: 'Resumed dry run...',
      doneMessage: 'Finished! Reload or reopen Following to check if any accounts remain.',
      initialStats: {
        unfollowed: 0,
        skippedExceptions: 0,
        failed: 0,
      },
      defaultConfig: DEFAULT_CONFIG,
      sanitizeConfig,
      isValidContext: isFollowingContext,
      findListDialog: findFollowingDialog,
      isLimitReached: (stats, cfg) => cfg.maxUnfollows > 0 && stats.unfollowed >= cfg.maxUnfollows,
      limitReachedMsg: (cfg) => `Reached limit of ${cfg.maxUnfollows} unfollows.`,
      processNext: async (scope, followingDialog, scrollContainer, ctx) => {
        const { doc, win, token, cfg, state } = ctx;
        const candidates = findUnfollowButtons(scope, doc, win);
        let button = null;
        for (const candidate of candidates) {
          if (!ctx.isAlreadyProcessed(candidate, ctx.getKey(candidate, scope))) {
            button = candidate;
            break;
          }
        }
        if (!button) return 'none';

        const info = extractUserInfo(button, scope);
        const row = findUserRow(button, scope);
        const key = info.handle ? `@${info.handle}` : '';
        const label = info.handle ? `@${info.handle}` : 'unknown account';

        if (!info.handle && ctx.hasAnyExceptions()) {
          ctx.markProcessed(button, key);
          state.stats.failed += 1;
          ctx.addLog(
            'warn',
            'Skipped an account whose username could not be verified (protected while exceptions are set).'
          );
          ctx.emit();
          ctx.scrollContainerBy(scrollContainer, ctx.getRowAdvanceHeight(row, button, 64));
          return 'processed';
        }

        if (ctx.hasException(info.handle)) {
          ctx.markProcessed(button, key);
          state.stats.skippedExceptions += 1;
          ctx.addLog('info', `Kept ${label} (exception).`);
          ctx.emit();
          ctx.scrollContainerBy(scrollContainer, ctx.getRowAdvanceHeight(row, button, 64));
          return 'processed';
        }

        if (cfg.dryRun) {
          ctx.markProcessed(button, key);
          state.stats.unfollowed += 1;
          state.message = `[Dry run] Simulated unfollow (${state.stats.unfollowed})...`;
          ctx.addLog('info', `[Dry run] Would unfollow ${label}.`);
          ctx.emit();
          ctx.scrollContainerBy(scrollContainer, ctx.getRowAdvanceHeight(row, button, 64));
          const dryDelay = Math.min(ctx.computeActionDelayMs(cfg), 300);
          if (!(await ctx.interruptibleSleep(dryDelay, token))) return 'aborted';
          return 'processed';
        }

        ctx.scrollTargetIntoView(button);
        const settleMs = Math.min(100, cfg.scrollWaitMs);
        if (settleMs > 0) {
          if (!(await ctx.interruptibleSleep(settleMs, token))) return 'aborted';
        }

        if (typeof button.click === 'function') {
          button.click();
        }

        const confirmProbe = await ctx.pollUntil(token, 3000, 100, () => {
          const confirmBtn = findConfirmButton(doc, button, followingDialog, win);
          if (confirmBtn) return { confirmBtn, alreadyUnfollowed: false };
          if (isButtonUnfollowed(button, row, info.handle, scope)) {
            return { confirmBtn: null, alreadyUnfollowed: true };
          }
          return null;
        });
        if (confirmProbe.aborted || ctx.isStopped()) return 'aborted';

        const outcome = confirmProbe.result || { confirmBtn: null, alreadyUnfollowed: false };
        if (outcome.confirmBtn) {
          if (typeof outcome.confirmBtn.click === 'function') {
            outcome.confirmBtn.click();
          }
          await ctx.pollUntil(token, 2000, 100, () =>
            !findConfirmButton(doc, button, followingDialog, win) ? true : null
          );
          if (ctx.isStopped()) return 'aborted';

          ctx.markProcessed(button, key);
          state.stats.unfollowed += 1;
          state.message = `Unfollowed ${label} (${state.stats.unfollowed} total).`;
          ctx.addLog('success', `Unfollowed ${label}.`);
          ctx.emit();
        } else if (outcome.alreadyUnfollowed) {
          ctx.markProcessed(button, key);
          state.stats.unfollowed += 1;
          state.message = `Unfollowed ${label} (${state.stats.unfollowed} total).`;
          ctx.addLog('success', `Unfollowed ${label}.`);
          ctx.emit();
        } else {
          ctx.markProcessed(button, key);
          state.stats.failed += 1;
          ctx.addLog('warn', `No confirmation dialog appeared for ${label}; skipped.`);
          ctx.emit();
        }

        ctx.scrollContainerBy(scrollContainer, ctx.getRowAdvanceHeight(row, button, 64));
        if (!(await ctx.checkRateLimit(followingDialog))) return 'aborted';
        if (cfg.maxUnfollows > 0 && state.stats.unfollowed >= cfg.maxUnfollows) {
          return 'limit';
        }

        const waitMs = ctx.computeActionDelayMs(cfg);
        if (!(await ctx.interruptibleSleep(waitMs, token))) return 'aborted';
        return 'processed';
      },
    });
  }

  /**
   * Creates the sequential Instagram follow-back controller for Followers lists.
   */
  function createFollowBackController(deps = {}) {
    return createIGLoopController(deps, {
      readyMessage: 'Ready on your Followers list.',
      invalidContextError: 'Open your Instagram Followers list first.',
      contextLostMsg: 'Stopped: Followers list was closed or page changed.',
      startMessage: 'Following back accounts...',
      dryRunStartMessage: 'Dry run started...',
      startLog: 'Started following back.',
      dryRunLog: 'Started in Dry Run mode (no accounts will be followed).',
      exceptionsActiveLog: (n) => `Skipping ${n} exception(s).`,
      resumeMessage: 'Resumed following back...',
      dryRunResumeMessage: 'Resumed dry run...',
      doneMessage: 'Finished! Reload or reopen Followers to check if any accounts remain.',
      initialStats: {
        followed: 0,
        skippedExceptions: 0,
        failed: 0,
      },
      defaultConfig: DEFAULT_FOLLOW_CONFIG,
      sanitizeConfig: sanitizeFollowConfig,
      isValidContext: isFollowersContext,
      findListDialog: findFollowersDialog,
      isLimitReached: (stats, cfg) => cfg.maxFollows > 0 && stats.followed >= cfg.maxFollows,
      limitReachedMsg: (cfg) => `Reached limit of ${cfg.maxFollows} follow backs.`,
      processNext: async (scope, followersDialog, scrollContainer, ctx) => {
        const { win, token, cfg, state } = ctx;
        const candidates = findFollowButtons(scope, win);
        let button = null;
        for (const candidate of candidates) {
          if (!ctx.isAlreadyProcessed(candidate, ctx.getKey(candidate, scope))) {
            button = candidate;
            break;
          }
        }
        if (!button) return 'none';

        const info = extractUserInfo(button, scope);
        const row = findUserRow(button, scope);
        const key = info.handle ? `@${info.handle}` : '';
        const label = info.handle ? `@${info.handle}` : 'unknown account';

        if (!info.handle && ctx.hasAnyExceptions()) {
          ctx.markProcessed(button, key);
          state.stats.failed += 1;
          ctx.addLog(
            'warn',
            'Skipped an account whose username could not be verified (exceptions are configured).'
          );
          ctx.emit();
          ctx.scrollContainerBy(scrollContainer, ctx.getRowAdvanceHeight(row, button, 64));
          return 'processed';
        }

        if (ctx.hasException(info.handle)) {
          ctx.markProcessed(button, key);
          state.stats.skippedExceptions += 1;
          ctx.addLog('info', `Skipped ${label} (exception).`);
          ctx.emit();
          ctx.scrollContainerBy(scrollContainer, ctx.getRowAdvanceHeight(row, button, 64));
          return 'processed';
        }

        if (cfg.dryRun) {
          ctx.markProcessed(button, key);
          state.stats.followed += 1;
          state.message = `[Dry run] Simulated follow (${state.stats.followed})...`;
          ctx.addLog('info', `[Dry run] Would follow ${label}.`);
          ctx.emit();
          ctx.scrollContainerBy(scrollContainer, ctx.getRowAdvanceHeight(row, button, 64));
          const dryDelay = Math.min(ctx.computeActionDelayMs(cfg), 300);
          if (!(await ctx.interruptibleSleep(dryDelay, token))) return 'aborted';
          return 'processed';
        }

        ctx.scrollTargetIntoView(button);
        const settleMs = Math.min(100, cfg.scrollWaitMs);
        if (settleMs > 0) {
          if (!(await ctx.interruptibleSleep(settleMs, token))) return 'aborted';
        }

        if (typeof button.click === 'function') {
          button.click();
        }

        const followProbe = await ctx.pollUntil(token, 2500, 100, () =>
          isButtonFollowed(button, row) ? true : null
        );
        if (followProbe.aborted || ctx.isStopped()) return 'aborted';

        if (followProbe.result) {
          ctx.markProcessed(button, key);
          state.stats.followed += 1;
          state.message = `Followed ${label} (${state.stats.followed} total).`;
          ctx.addLog('success', `Followed ${label}.`);
          ctx.emit();
        } else {
          ctx.markProcessed(button, key);
          state.stats.failed += 1;
          ctx.addLog('warn', `Follow button did not update for ${label}; skipped.`);
          ctx.emit();
        }

        ctx.scrollContainerBy(scrollContainer, ctx.getRowAdvanceHeight(row, button, 64));
        if (!(await ctx.checkRateLimit(followersDialog))) return 'aborted';
        if (cfg.maxFollows > 0 && state.stats.followed >= cfg.maxFollows) {
          return 'limit';
        }

        const waitMs = ctx.computeActionDelayMs(cfg);
        if (!(await ctx.interruptibleSleep(waitMs, token))) return 'aborted';
        return 'processed';
      },
    });
  }

  return {
    SELECTORS,
    DEFAULT_CONFIG,
    DEFAULT_FOLLOW_CONFIG,
    isInstagramHostUrl,
    isFollowingUrl,
    isFollowersUrl,
    isFollowingContext,
    isFollowersContext,
    parseInstagramUsername,
    parseExceptionList,
    parseExceptions,
    findFollowingDialog,
    findFollowersDialog,
    findScrollContainer,
    findUserRow,
    findUnfollowButtons,
    findFollowButtons,
    extractUserInfo,
    detectRateLimit,
    findConfirmButton,
    isButtonUnfollowed,
    isButtonFollowed,
    createUnfollowController,
    createFollowBackController,
  };
});
