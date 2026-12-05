(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.XUnfollowEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SELECTORS = Object.freeze({
    unfollowButton: '[data-testid$="-unfollow"]',
    followButton: '[data-testid$="-follow"]',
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
    // Delete Posts selectors
    tweetArticle: 'article[data-testid="tweet"]',
    cellInnerDiv: '[data-testid="cellInnerDiv"]',
    caretButton: '[data-testid="caret"]',
    unretweetButton: '[data-testid="unretweet"]',
    unretweetConfirm: '[data-testid="unretweetConfirm"]',
    socialContext: '[data-testid="socialContext"]',
    dropdown: '[data-testid="Dropdown"], [role="menu"], [data-base-ui-portal]',
    menuItem: '[role="menuitem"]',
    baseUi: '[id^="base-ui-"]',
    xButtonSlot: 'x-button-slot, [class*="x-button-slot"], [data-slot="x-button-slot"], [data-testid*="x-button-slot"]',
  });

  const FOLLOWING_TEXT_RE = /^(following|unfollow|folge ich|entfolgen)$/i;
  const FOLLOWING_ARIA_RE = /^(following|unfollow|folge ich|entfolgen)\s+@/i;
  const FOLLOW_TEXT_RE = /^(follow|follow back|folgen|zurückfolgen)$/i;
  const FOLLOW_ARIA_RE = /^(follow|follow back|folgen|zurückfolgen)\s+@/i;
  const PENDING_TEXT_RE = /^(pending|requested|ausstehend|angefragt)$/i;
  const PENDING_ARIA_RE = /^(pending|requested|ausstehend|angefragt)\s+@/i;
  const FOLLOWS_YOU_TEXT_RE =
    /^(follows you|folgt dir|vous suit|te sigue|ti segue|segue você|volgt jou|フォローされています|나를 팔로우합니다)$/i;
  const CONFIRM_TEXT_RE = /^(unfollow|entfolgen)(\s+@[A-Za-z0-9_]{1,15})?$/i;

  const DELETE_TEXT_RE = /^(delete|löschen)$/i;
  const UNDO_REPOST_TEXT_RE = /^(undo repost|undo retweet|repost rückgängig.*|retweet rückgängig.*)$/i;
  const MORE_ARIA_RE = /^(more|mehr|menu|options)$/i;
  const REPOSTED_CONTEXT_RE = /(you reposted|you retweeted|du hast repostet|du hast retweetet)/i;
  const NON_MENU_ACTION_RE = /\b(reply|replies|retweet|repost|unretweet|like|unlike|bookmark|share|grok|analytics|view post analytics)\b/i;
  const PROFILE_SUB_TABS = new Set(['with_replies', 'replies', 'media', 'highlights']);
  const FOLLOWERS_SUB_TABS = new Set(['followers', 'verified_followers', 'followers_you_follow']);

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
    skipFollowers: true,
    whitelist: '',
    dryRun: false,
    enableJitter: true,
    scrollWaitMs: 2000,
  });

  const DEFAULT_FOLLOW_CONFIG = Object.freeze({
    delaySeconds: 1.5,
    retryLimit: 10,
    maxFollows: 0,
    excludeHandles: '',
    dryRun: false,
    enableJitter: true,
    scrollWaitMs: 2000,
  });

  const DEFAULT_DELETE_CONFIG = Object.freeze({
    delaySeconds: 1.5,
    retryLimit: 10,
    maxDeletes: 0,
    undoReposts: true,
    excludeKeywords: '',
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
      if (segments.length === 1 && segments[0].toLowerCase() === 'following') {
        return true;
      }
      if (segments.length !== 2 || segments[1].toLowerCase() !== 'following') {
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
   * Returns true if urlString points to a user's /followers, /verified_followers, or /followers_you_follow page.
   */
  function isFollowersPage(urlString) {
    if (typeof urlString !== 'string' || !urlString) return false;
    try {
      const parsed = new URL(urlString);
      const host = parsed.hostname.toLowerCase();
      if (host !== 'x.com' && host !== 'www.x.com' && host !== 'twitter.com' && host !== 'www.twitter.com') {
        return false;
      }
      const trimmedPath = parsed.pathname.replace(/\/+$/, '');
      const segments = trimmedPath.split('/').filter(Boolean);
      if (segments.length === 1 && segments[0].toLowerCase() === 'followers') {
        return true;
      }
      if (segments.length !== 2 || !FOLLOWERS_SUB_TABS.has(segments[1].toLowerCase())) {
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
   * Extracts the profile handle if urlString is a user profile posts page on x.com or twitter.com.
   */
  function getProfileHandleFromUrl(urlString) {
    if (typeof urlString !== 'string' || !urlString) return '';
    try {
      const parsed = new URL(urlString);
      const host = parsed.hostname.toLowerCase();
      if (host !== 'x.com' && host !== 'www.x.com' && host !== 'twitter.com' && host !== 'www.twitter.com') {
        return '';
      }
      const trimmedPath = parsed.pathname.replace(/\/+$/, '');
      const segments = trimmedPath.split('/').filter(Boolean);
      if (segments.length === 0 || segments.length > 2) {
        return '';
      }
      const handle = segments[0];
      if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
        return '';
      }
      if (RESERVED_PATHS.has(handle.toLowerCase())) {
        return '';
      }
      if (segments.length === 2 && !PROFILE_SUB_TABS.has(segments[1].toLowerCase())) {
        return '';
      }
      return handle;
    } catch {
      return '';
    }
  }

  /**
   * Returns true if urlString points to a user's profile posts/replies/media/highlights page.
   */
  function isProfilePostsPage(urlString) {
    return Boolean(getProfileHandleFromUrl(urlString));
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

  function countUserActionButtonsIn(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return 0;
    const btns = el.querySelectorAll('button, [role="button"]');
    let count = 0;
    for (const b of btns) {
      const tid = typeof b.getAttribute === 'function' ? b.getAttribute('data-testid') || '' : '';
      const text = ((b && b.textContent) || '').trim();
      const aria = typeof b.getAttribute === 'function' ? (b.getAttribute('aria-label') || '').trim() : '';
      if (
        tid.endsWith('-unfollow') ||
        tid.endsWith('-follow') ||
        FOLLOWING_TEXT_RE.test(text) ||
        FOLLOWING_ARIA_RE.test(aria) ||
        FOLLOW_TEXT_RE.test(text) ||
        FOLLOW_ARIA_RE.test(aria)
      ) {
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
      const innerCell = button.closest(SELECTORS.cellInnerDiv);
      if (innerCell && countUserActionButtonsIn(innerCell) <= 1) {
        return innerCell;
      }
    }

    let current = button.parentElement || null;
    let depth = 0;
    while (current && depth < 12) {
      const tag = typeof current.tagName === 'string' ? current.tagName.toUpperCase() : '';
      if (tag === 'MAIN' || tag === 'SECTION' || tag === 'BODY' || tag === 'HTML') {
        break;
      }
      const actionCount = countUserActionButtonsIn(current);
      if (actionCount > 1) {
        break;
      }
      if (hasProfileLinkOrHandle(current)) {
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

  function findActionButtons(rootEl, doc, win, opts) {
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

    // Priority 1: data-testid selector
    const testIdButtons = scope.querySelectorAll(opts.testIdSelector);
    for (const btn of testIdButtons) {
      if (isExcludedContainer(btn, Boolean(opts.excludeDialogForTestId))) continue;
      addCandidate(btn);
    }

    // Priority 2: aria-label regex
    const ariaButtons = scope.querySelectorAll('button[aria-label], [role="button"][aria-label]');
    for (const btn of ariaButtons) {
      if (isExcludedContainer(btn, true)) continue;
      const aria = typeof btn.getAttribute === 'function' ? (btn.getAttribute('aria-label') || '').trim() : '';
      if (opts.ariaRe.test(aria)) {
        addCandidate(btn);
      }
    }

    // Priority 3: Tailwind UI fallback matching visible text inside a user row
    const genericButtons = scope.querySelectorAll('button, [role="button"]');
    for (const btn of genericButtons) {
      if (seen.has(btn)) continue;
      if (isExcludedContainer(btn, true)) continue;
      const text = ((btn && btn.textContent) || '').trim();
      if (opts.textRe.test(text) && findUserRow(btn)) {
        addCandidate(btn);
      }
    }

    return results;
  }

  /**
   * Finds candidate unfollow buttons in priority order (data-testid, aria-label, Tailwind text).
   */
  function findUnfollowButtons(rootEl, doc, win) {
    return findActionButtons(rootEl, doc, win, {
      testIdSelector: SELECTORS.unfollowButton,
      ariaRe: FOLLOWING_ARIA_RE,
      textRe: FOLLOWING_TEXT_RE,
      excludeDialogForTestId: false,
    });
  }

  /**
   * Finds candidate follow-back buttons in priority order (data-testid, aria-label, Tailwind text).
   */
  function findFollowBackButtons(rootEl, doc, win) {
    return findActionButtons(rootEl, doc, win, {
      testIdSelector: SELECTORS.followButton,
      ariaRe: FOLLOW_ARIA_RE,
      textRe: FOLLOW_TEXT_RE,
      excludeDialogForTestId: true,
    });
  }

  function containerHasFollowsYouBadge(container) {
    if (!container) return false;
    if (typeof container.querySelector === 'function') {
      if (container.querySelector(SELECTORS.followsYou)) {
        return true;
      }
      if (container.querySelector('[aria-label="Follows you"], [aria-label="Folgt dir"]')) {
        return true;
      }
    }
    if (typeof container.querySelectorAll === 'function') {
      const nodes = container.querySelectorAll('span, div, p');
      for (const node of nodes) {
        const text = ((node && node.textContent) || '').trim();
        if (FOLLOWS_YOU_TEXT_RE.test(text)) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Detects whether a user row carries a "Follows you" / localized follower indicator.
   */
  function hasFollowsYouIndicator(cell, button) {
    if (containerHasFollowsYouBadge(cell)) {
      return true;
    }

    let current = (cell && cell.parentElement) || (button && button.parentElement) || null;
    let depth = 0;
    while (current && depth < 2) {
      const tag = typeof current.tagName === 'string' ? current.tagName.toUpperCase() : '';
      if (tag === 'MAIN' || tag === 'SECTION' || tag === 'BODY' || tag === 'HTML') {
        break;
      }
      if (countUserActionButtonsIn(current) <= 1 && containerHasFollowsYouBadge(current)) {
        return true;
      }
      current = current.parentElement || null;
      depth += 1;
    }
    return false;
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

    const followsYou = hasFollowsYouIndicator(cell, button);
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

  /**
   * Checks whether a clicked Follow / Follow back button transitioned to Following or Pending.
   */
  function isButtonFollowed(button, cell, userId, doc) {
    if (button && typeof button.getAttribute === 'function') {
      const currentTestId = button.getAttribute('data-testid');
      if (
        typeof currentTestId === 'string' &&
        currentTestId &&
        (currentTestId.endsWith('-unfollow') || currentTestId.endsWith('-cancel'))
      ) {
        return true;
      }
      const aria = (button.getAttribute('aria-label') || '').trim();
      if (aria && (FOLLOWING_ARIA_RE.test(aria) || PENDING_ARIA_RE.test(aria))) {
        return true;
      }
    }

    if (button && typeof button.textContent === 'string') {
      const text = button.textContent.trim();
      if (FOLLOWING_TEXT_RE.test(text) || PENDING_TEXT_RE.test(text)) {
        return true;
      }
    }

    if (userId && userId.endsWith('-follow')) {
      const prefix = userId.slice(0, -'-follow'.length);
      const followedSelector = `[data-testid="${prefix}-unfollow"], [data-testid="${prefix}-cancel"]`;
      if (cell && typeof cell.querySelector === 'function' && cell.querySelector(followedSelector)) {
        return true;
      }
      if (doc && typeof doc.querySelector === 'function' && doc.querySelector(followedSelector)) {
        return true;
      }
    }

    if (button && button.isConnected === false) {
      return true;
    }

    return false;
  }

  /**
   * Finds post elements inside rootEl (article[data-testid="tweet"], article, or post cellInnerDiv).
   */
  function findPostElements(rootEl, doc, win) {
    const scope = rootEl || doc;
    if (!scope || typeof scope.querySelectorAll !== 'function') return [];

    const seen = new Set();
    const results = [];
    const addPost = (el) => {
      if (!el || seen.has(el)) return;
      if (!isElementVisible(el, win)) return;
      seen.add(el);
      results.push(el);
    };

    const tweetArticles = scope.querySelectorAll(SELECTORS.tweetArticle);
    for (const el of tweetArticles) {
      addPost(el);
    }
    if (results.length > 0) return results;

    const articles = scope.querySelectorAll('article');
    for (const el of articles) {
      addPost(el);
    }
    if (results.length > 0) return results;

    const cells = scope.querySelectorAll(SELECTORS.cellInnerDiv);
    for (const cell of cells) {
      if (!cell || typeof cell.querySelector !== 'function') continue;
      const looksLikePost = Boolean(
        cell.querySelector('a[href*="/status/"]') ||
          cell.querySelector(SELECTORS.caretButton) ||
          cell.querySelector(SELECTORS.xButtonSlot) ||
          cell.querySelector('button[aria-label="More"], [role="button"][aria-label="More"]')
      );
      if (looksLikePost) {
        addPost(cell);
      }
    }
    return results;
  }

  /**
   * Extracts a stable tweet status key (`status:<id>`) from a post element if present.
   */
  function getPostKey(postEl) {
    if (!postEl || typeof postEl.querySelectorAll !== 'function') return '';
    const links = postEl.querySelectorAll('a[href*="/status/"]');
    for (const link of links) {
      const href = typeof link.getAttribute === 'function' ? link.getAttribute('href') || '' : '';
      const match = /\/status\/(\d+)/.exec(href);
      if (match) {
        return `status:${match[1]}`;
      }
    }
    return '';
  }

  /**
   * Finds the active unretweet/undo-repost button on a reposted post element.
   */
  function findUnretweetButton(postEl, win) {
    if (!postEl) return null;
    if (typeof postEl.querySelector === 'function') {
      const explicit = postEl.querySelector(SELECTORS.unretweetButton);
      if (explicit && isElementVisible(explicit, win)) {
        return explicit;
      }
    }
    if (typeof postEl.querySelectorAll === 'function') {
      const ariaBtns = postEl.querySelectorAll('button[aria-label], [role="button"][aria-label]');
      for (const btn of ariaBtns) {
        if (!isElementVisible(btn, win)) continue;
        const aria = typeof btn.getAttribute === 'function' ? btn.getAttribute('aria-label') || '' : '';
        if (/reposted|retweeted/i.test(aria)) {
          return btn;
        }
      }
    }
    if (typeof postEl.querySelector === 'function') {
      const ctx = postEl.querySelector(SELECTORS.socialContext);
      const ctxText = (ctx && ctx.textContent) || '';
      if (REPOSTED_CONTEXT_RE.test(ctxText)) {
        const retweetBtn =
          postEl.querySelector('[data-testid="retweet"]') ||
          postEl.querySelector('button[aria-label*="Repost" i], [role="button"][aria-label*="Repost" i]');
        if (retweetBtn && isElementVisible(retweetBtn, win)) {
          return retweetBtn;
        }
      }
    }
    return null;
  }

  /**
   * Finds the "Undo repost" confirmation menu item/button after clicking unretweet.
   */
  function findUndoRepostConfirm(doc, win) {
    if (!doc) return null;
    if (typeof doc.querySelector === 'function') {
      const explicit = doc.querySelector(SELECTORS.unretweetConfirm);
      if (explicit && isElementVisible(explicit, win)) {
        return explicit;
      }
    }
    if (typeof doc.querySelectorAll === 'function') {
      const containers = [
        ...Array.from(doc.querySelectorAll(SELECTORS.dropdown)),
        ...Array.from(doc.querySelectorAll(SELECTORS.layers)),
      ];
      for (const container of containers) {
        if (!container || typeof container.querySelectorAll !== 'function') continue;
        const items = container.querySelectorAll(`${SELECTORS.menuItem}, ${SELECTORS.baseUi}, button, [role="button"]`);
        for (const item of items) {
          if (!isElementVisible(item, win)) continue;
          if (typeof item.closest === 'function' && item.closest('article')) continue;
          const text = ((item && item.textContent) || '').trim();
          if (UNDO_REPOST_TEXT_RE.test(text)) {
            const target =
              typeof item.closest === 'function'
                ? item.closest(`${SELECTORS.menuItem}, ${SELECTORS.baseUi}, button, [role="button"]`) || item
                : item;
            if (isElementVisible(target, win)) return target;
          }
        }
      }
    }
    return null;
  }

  function resolveClickableMenuTrigger(rawEl) {
    if (!rawEl) return null;
    if (typeof rawEl.closest === 'function') {
      const ancestorBtn = rawEl.closest('button, [role="button"]');
      if (ancestorBtn) return ancestorBtn;
    }
    if (typeof rawEl.querySelector === 'function') {
      const childBtn = rawEl.querySelector('button, [role="button"]');
      if (childBtn) return childBtn;
    }
    return rawEl;
  }

  function isNonMenuPostAction(btn) {
    if (!btn || typeof btn.getAttribute !== 'function') return false;
    const tid = btn.getAttribute('data-testid') || '';
    const aria = btn.getAttribute('aria-label') || '';
    return NON_MENU_ACTION_RE.test(tid) || NON_MENU_ACTION_RE.test(aria);
  }

  /**
   * Finds the post options ("More" / caret / x-button-slot) menu trigger inside a post element.
   */
  function findPostMenuButton(postEl, win) {
    if (!postEl) return null;

    if (typeof postEl.querySelector === 'function') {
      const caret = postEl.querySelector(SELECTORS.caretButton);
      if (caret && isElementVisible(caret, win)) {
        return resolveClickableMenuTrigger(caret);
      }
    }

    if (typeof postEl.querySelectorAll === 'function') {
      const hasPopupBtns = postEl.querySelectorAll(
        'button[aria-haspopup="menu"], [role="button"][aria-haspopup="menu"], button[aria-label], [role="button"][aria-label]'
      );
      for (const raw of hasPopupBtns) {
        const btn = resolveClickableMenuTrigger(raw);
        if (!btn || !isElementVisible(btn, win) || isNonMenuPostAction(btn)) continue;
        const hasPopup = typeof btn.getAttribute === 'function' && btn.getAttribute('aria-haspopup') === 'menu';
        const aria = typeof btn.getAttribute === 'function' ? (btn.getAttribute('aria-label') || '').trim() : '';
        if (hasPopup || MORE_ARIA_RE.test(aria)) {
          return btn;
        }
      }

      const slots = postEl.querySelectorAll(SELECTORS.xButtonSlot);
      let fallbackSlotBtn = null;
      for (const slot of slots) {
        const btn = resolveClickableMenuTrigger(slot);
        if (!btn || !isElementVisible(btn, win) || isNonMenuPostAction(btn)) continue;
        const hasPopup = typeof btn.getAttribute === 'function' && btn.getAttribute('aria-haspopup') === 'menu';
        const aria = typeof btn.getAttribute === 'function' ? (btn.getAttribute('aria-label') || '').trim() : '';
        if (hasPopup || MORE_ARIA_RE.test(aria)) {
          return btn;
        }
        if (!fallbackSlotBtn) {
          fallbackSlotBtn = btn;
        }
      }
      if (fallbackSlotBtn) return fallbackSlotBtn;
    }

    return null;
  }

  function resolveDeleteClickable(el, win) {
    if (!el) return null;
    const target =
      typeof el.closest === 'function'
        ? el.closest(`${SELECTORS.menuItem}, ${SELECTORS.baseUi}, button, [role="button"]`) || el
        : el;
    return isElementVisible(target, win) ? target : null;
  }

  /**
   * Finds the "Delete" menu item in an open dropdown/Base-UI/Tailwind portal menu.
   */
  function findDeleteMenuItem(doc, win) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;

    // Priority 1: Classic [role="menuitem"]
    const menuItems = doc.querySelectorAll(SELECTORS.menuItem);
    for (const item of menuItems) {
      if (!isElementVisible(item, win)) continue;
      const text = ((item && item.textContent) || '').trim();
      if (DELETE_TEXT_RE.test(text)) {
        return item;
      }
    }

    // Priority 2: Base UI elements ([id^="base-ui-"], e.g. id="base-ui-_r_1ec_")
    const baseUiNodes = doc.querySelectorAll(SELECTORS.baseUi);
    for (const node of baseUiNodes) {
      if (!isElementVisible(node, win)) continue;
      if (typeof node.closest === 'function' && node.closest('article')) continue;
      const text = ((node && node.textContent) || '').trim();
      if (DELETE_TEXT_RE.test(text)) {
        const target = resolveDeleteClickable(node, win);
        if (target) return target;
      }
    }

    // Priority 3: Tailwind inner label (.relative.min-w-0.flex-1) or dropdown/#layers portal
    const fallbackNodes = [
      ...Array.from(doc.querySelectorAll('.relative.min-w-0.flex-1')),
      ...Array.from(
        doc.querySelectorAll(
          `${SELECTORS.dropdown} button, ${SELECTORS.dropdown} [role="button"], ${SELECTORS.dropdown} div, ${SELECTORS.dropdown} span, ${SELECTORS.layers} button, ${SELECTORS.layers} [role="button"]`
        )
      ),
    ];
    for (const node of fallbackNodes) {
      if (!isElementVisible(node, win)) continue;
      if (typeof node.closest === 'function' && node.closest('article')) continue;
      const text = ((node && node.textContent) || '').trim();
      if (DELETE_TEXT_RE.test(text)) {
        const target = resolveDeleteClickable(node, win);
        if (target) return target;
      }
    }

    return null;
  }

  /**
   * Finds the confirmation "Delete" button inside X's confirmation sheet or portal dialog.
   */
  function findDeleteConfirmButton(doc, clickedMenuItem, win) {
    if (!doc) return null;

    if (typeof doc.querySelector === 'function') {
      const explicit = doc.querySelector(SELECTORS.confirmButton);
      if (explicit && explicit !== clickedMenuItem && isElementVisible(explicit, win)) {
        return explicit;
      }
    }

    if (typeof doc.querySelectorAll === 'function') {
      const dialogs = doc.querySelectorAll(SELECTORS.dialog);
      for (const dialog of dialogs) {
        if (!dialog || typeof dialog.querySelectorAll !== 'function') continue;
        const buttons = dialog.querySelectorAll('button, [role="button"]');
        for (const btn of buttons) {
          if (btn === clickedMenuItem) continue;
          if (typeof btn.closest === 'function' && btn.closest('article')) continue;
          if (!isElementVisible(btn, win)) continue;
          const text = ((btn && btn.textContent) || '').trim();
          if (DELETE_TEXT_RE.test(text)) {
            return btn;
          }
        }
      }

      const portalButtons = doc.querySelectorAll(
        `${SELECTORS.layers} button, ${SELECTORS.layers} [role="button"], ${SELECTORS.baseUi} button, ${SELECTORS.baseUi} [role="button"], button, [role="button"]`
      );
      for (const btn of portalButtons) {
        if (btn === clickedMenuItem) continue;
        if (typeof btn.getAttribute === 'function' && btn.getAttribute('role') === 'menuitem') continue;
        if (typeof btn.closest === 'function') {
          if (btn.closest(SELECTORS.main) || btn.closest('article')) continue;
          if (btn.closest(SELECTORS.sidebar) || btn.closest('header')) continue;
        }
        if (!isElementVisible(btn, win)) continue;
        const text = ((btn && btn.textContent) || '').trim();
        if (DELETE_TEXT_RE.test(text)) {
          return btn;
        }
      }
    }

    return null;
  }

  function parseExcludeKeywords(rawText) {
    if (typeof rawText !== 'string' || !rawText.trim()) return [];
    return rawText
      .split(/[\n,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }

  function dismissOpenMenu(doc, win) {
    if (typeof KeyboardEvent === 'function') {
      try {
        const evt = new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          bubbles: true,
        });
        if (doc && typeof doc.dispatchEvent === 'function') doc.dispatchEvent(evt);
        if (win && typeof win.dispatchEvent === 'function') win.dispatchEvent(evt);
      } catch {
        // Ignore synthetic keyboard event errors.
      }
    }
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
      skipFollowers: src.skipFollowers === undefined ? DEFAULT_CONFIG.skipFollowers : Boolean(src.skipFollowers),
      whitelist: typeof src.whitelist === 'string' ? src.whitelist : '',
    };
  }

  function sanitizeFollowConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const max = Number(src.maxFollows);
    return {
      ...sanitizeBaseConfig(src, DEFAULT_FOLLOW_CONFIG),
      maxFollows: Number.isFinite(max) && max > 0 ? Math.floor(max) : 0,
      excludeHandles: typeof src.excludeHandles === 'string' ? src.excludeHandles : '',
    };
  }

  function sanitizeDeleteConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const max = Number(src.maxDeletes);
    return {
      ...sanitizeBaseConfig(src, DEFAULT_DELETE_CONFIG),
      maxDeletes: Number.isFinite(max) && max > 0 ? Math.floor(max) : 0,
      undoReposts: src.undoReposts === undefined ? DEFAULT_DELETE_CONFIG.undoReposts : Boolean(src.undoReposts),
      excludeKeywords: typeof src.excludeKeywords === 'string' ? src.excludeKeywords : '',
    };
  }

  /**
   * Shared sequential loop/lifecycle controller used by Unfollow and Delete Posts modes.
   */
  function createLoopController(deps = {}, spec) {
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
      message: spec.readyMessage,
      stats: { ...spec.initialStats },
      config: { ...spec.defaultConfig },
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

    function getRowAdvanceHeight(elA, elB, fallbackHeight) {
      const target = elA || elB;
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
      const session = spec.createSession(cfg);
      let retryCount = 0;
      let spinnerWaits = 0;

      const ctx = {
        doc,
        win,
        token,
        cfg,
        state,
        session,
        emit,
        addLog,
        scrollByAmount,
        getRowAdvanceHeight,
        scrollTargetIntoView,
        interruptibleSleep,
        pollUntil,
        computeActionDelayMs,
        isStopped: () => stopRequested || token !== runToken,
        checkRateLimit: async () => {
          if (detectRateLimit(doc)) {
            setPausedState(
              'rate_limited',
              'Rate limit toast detected. Paused safely — wait a few minutes before resuming.',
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
        if (!spec.isValidUrl(currentUrl)) {
          finishWith('stopped', spec.navigatedAwayMsg, 'warn');
          return;
        }

        if (spec.isLimitReached(state.stats, cfg)) {
          finishWith('done', spec.limitReachedMsg(cfg), 'success');
          return;
        }

        const rootEl =
          (doc && (doc.querySelector(SELECTORS.primaryColumn) || doc.querySelector(SELECTORS.main))) || doc;
        const outcome = await spec.processNext(rootEl, ctx);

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

        const prevHeight = getScrollMetrics().maxScrollHeight;
        const hasSpinner = Boolean(
          rootEl && typeof rootEl.querySelector === 'function' && rootEl.querySelector(SELECTORS.progressBar)
        );

        if (hasSpinner && spinnerWaits < 15) {
          spinnerWaits += 1;
          state.message = `Waiting for X to load more ${spec.scrollItemLabel}...`;
          addLog('info', `Waiting for X to load more ${spec.scrollItemLabel}...`);
          emit();
          scrollToBottom();
          if (!(await interruptibleSleep(cfg.scrollWaitMs, token))) return;
          continue;
        }

        retryCount += 1;
        if (retryCount >= cfg.retryLimit) {
          finishWith('done', spec.doneMessage, 'success');
          return;
        }

        state.message = `Scrolling down to load more ${spec.scrollItemLabel}...`;
        addLog('info', `Scrolling to load more ${spec.scrollItemLabel} (check ${retryCount}/${cfg.retryLimit})...`);
        emit();

        if (!(await performScrollRefresh(retryCount, token))) return;
        if (!(await interruptibleSleep(cfg.scrollWaitMs, token))) return;

        const newHeight = getScrollMetrics().maxScrollHeight;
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
      if (!spec.isValidUrl(currentUrl)) {
        return { ok: false, error: spec.invalidUrlError, state: cloneState() };
      }

      const cfg = spec.sanitizeConfig(rawConfig);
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

  /**
   * Creates the sequential unfollow controller with injectable DOM/timer dependencies.
   */
  function createUnfollowController(deps = {}) {
    return createLoopController(deps, {
      readyMessage: 'Ready on your Following page.',
      invalidUrlError: 'Open your X/Twitter Following page first.',
      navigatedAwayMsg: 'Stopped: navigated away from a Following page.',
      startMessage: 'Unfollowing accounts...',
      dryRunStartMessage: 'Dry run started...',
      startLog: 'Started unfollowing.',
      dryRunLog: 'Started in Dry Run mode (no accounts will be unfollowed).',
      resumeMessage: 'Resumed unfollowing...',
      dryRunResumeMessage: 'Resumed dry run...',
      doneMessage: 'Finished! Reload the page to check if any accounts remain.',
      scrollItemLabel: 'accounts',
      initialStats: {
        unfollowed: 0,
        skippedWhitelist: 0,
        skippedFollowers: 0,
        failed: 0,
      },
      defaultConfig: DEFAULT_CONFIG,
      sanitizeConfig,
      isValidUrl: isFollowingPage,
      isLimitReached: (stats, cfg) => cfg.maxUnfollows > 0 && stats.unfollowed >= cfg.maxUnfollows,
      limitReachedMsg: (cfg) => `Reached limit of ${cfg.maxUnfollows} unfollows.`,
      createSession: (cfg) => ({
        whitelistSet: parseWhitelist(cfg.whitelist),
        processedKeys: new Set(),
        processedElements: new WeakSet(),
      }),
      processNext: async (rootEl, ctx) => {
        const { doc, win, token, cfg, state, session } = ctx;
        const getKey = (btn) => {
          const uid = typeof btn.getAttribute === 'function' ? btn.getAttribute('data-testid') || '' : '';
          if (uid) return uid;
          const info = extractUserInfo(btn);
          return info.handle ? `@${info.handle}` : '';
        };
        const isProcessed = (btn, key) =>
          session.processedElements.has(btn) || Boolean(key && session.processedKeys.has(key));
        const markProcessed = (btn, key) => {
          session.processedElements.add(btn);
          if (key) session.processedKeys.add(key);
        };

        const candidates = findUnfollowButtons(rootEl, doc, win);
        let button = null;
        for (const candidate of candidates) {
          if (!isProcessed(candidate, getKey(candidate))) {
            button = candidate;
            break;
          }
        }
        if (!button) return 'none';

        const info = extractUserInfo(button);
        const cell = findUserRow(button);
        const key = info.userId || (info.handle ? `@${info.handle}` : '');
        const label = info.handle ? `@${info.handle}` : info.userId || 'unknown user';

        if (info.handle && session.whitelistSet.has(info.handle)) {
          markProcessed(button, key);
          state.stats.skippedWhitelist += 1;
          ctx.addLog('info', `Skipped ${label} (whitelisted).`);
          ctx.emit();
          ctx.scrollByAmount(ctx.getRowAdvanceHeight(cell, button, 90));
          return 'processed';
        }

        if (cfg.skipFollowers && info.followsYou) {
          markProcessed(button, key);
          state.stats.skippedFollowers += 1;
          ctx.addLog('info', `Skipped ${label} (follows you).`);
          ctx.emit();
          ctx.scrollByAmount(ctx.getRowAdvanceHeight(cell, button, 90));
          return 'processed';
        }

        if (cfg.dryRun) {
          markProcessed(button, key);
          state.stats.unfollowed += 1;
          state.message = `[Dry run] Simulated unfollow (${state.stats.unfollowed})...`;
          ctx.addLog('info', `[Dry run] Would unfollow ${label}.`);
          ctx.emit();
          ctx.scrollByAmount(ctx.getRowAdvanceHeight(cell, button, 90));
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
          const confirmBtn = findConfirmButton(doc, button, win);
          if (confirmBtn) return { confirmBtn, alreadyUnfollowed: false };
          if (isButtonUnfollowed(button, cell, info.userId, doc)) {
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
          await ctx.pollUntil(token, 2000, 100, () => (!findConfirmButton(doc, button, win) ? true : null));
          if (ctx.isStopped()) return 'aborted';

          markProcessed(button, key);
          state.stats.unfollowed += 1;
          state.message = `Unfollowed ${label} (${state.stats.unfollowed} total).`;
          ctx.addLog('success', `Unfollowed ${label}.`);
          ctx.emit();
        } else if (outcome.alreadyUnfollowed) {
          markProcessed(button, key);
          state.stats.unfollowed += 1;
          state.message = `Unfollowed ${label} (${state.stats.unfollowed} total).`;
          ctx.addLog('success', `Unfollowed ${label}.`);
          ctx.emit();
        } else {
          markProcessed(button, key);
          state.stats.failed += 1;
          ctx.addLog('warn', `No confirmation sheet appeared for ${label}; skipped.`);
          ctx.emit();
        }

        ctx.scrollByAmount(ctx.getRowAdvanceHeight(cell, button, 100));

        if (!(await ctx.checkRateLimit())) return 'aborted';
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
   * Creates the sequential delete-posts controller with injectable DOM/timer dependencies.
   */
  function createDeletePostsController(deps = {}) {
    function isDropdownOpen(doc, win) {
      if (!doc || typeof doc.querySelectorAll !== 'function') return false;
      const menus = doc.querySelectorAll(SELECTORS.dropdown);
      for (const m of menus) {
        if (isElementVisible(m, win)) return true;
      }
      return false;
    }

    return createLoopController(deps, {
      readyMessage: 'Ready on your X profile page.',
      invalidUrlError: 'Open your X/Twitter profile page (x.com/USERNAME) first.',
      navigatedAwayMsg: 'Stopped: navigated away from a profile posts page.',
      startMessage: 'Deleting posts...',
      dryRunStartMessage: 'Dry run started (no posts will be deleted)...',
      startLog: 'Started deleting posts.',
      dryRunLog: 'Started in Dry Run mode (no posts will be deleted).',
      resumeMessage: 'Resumed deleting posts...',
      dryRunResumeMessage: 'Resumed dry run...',
      doneMessage: 'Finished! Reload the page to check if any posts remain.',
      scrollItemLabel: 'posts',
      initialStats: {
        deleted: 0,
        undoneReposts: 0,
        skipped: 0,
        failed: 0,
      },
      defaultConfig: DEFAULT_DELETE_CONFIG,
      sanitizeConfig: sanitizeDeleteConfig,
      isValidUrl: isProfilePostsPage,
      isLimitReached: (stats, cfg) =>
        cfg.maxDeletes > 0 && stats.deleted + stats.undoneReposts >= cfg.maxDeletes,
      limitReachedMsg: (cfg) => `Reached limit of ${cfg.maxDeletes} posts.`,
      createSession: (cfg) => ({
        keywords: parseExcludeKeywords(cfg.excludeKeywords),
        processedKeys: new Set(),
        processedElements: new WeakSet(),
      }),
      processNext: async (rootEl, ctx) => {
        const { doc, win, token, cfg, state, session } = ctx;
        const isProcessed = (postEl, key) =>
          session.processedElements.has(postEl) || Boolean(key && session.processedKeys.has(key));
        const markProcessed = (postEl, key) => {
          session.processedElements.add(postEl);
          if (key) session.processedKeys.add(key);
        };

        const posts = findPostElements(rootEl, doc, win);
        let postEl = null;
        for (const candidate of posts) {
          const key = getPostKey(candidate);
          if (!isProcessed(candidate, key)) {
            postEl = candidate;
            break;
          }
        }
        if (!postEl) return 'none';

        const key = getPostKey(postEl);
        const label = key ? key.replace('status:', '#') : 'post';
        const postText = ((postEl && postEl.textContent) || '').toLowerCase();

        if (session.keywords.length > 0 && session.keywords.some((kw) => postText.includes(kw))) {
          markProcessed(postEl, key);
          state.stats.skipped += 1;
          ctx.addLog('info', `Skipped ${label} (matched keyword).`);
          ctx.emit();
          ctx.scrollByAmount(ctx.getRowAdvanceHeight(postEl, null, 120));
          return 'processed';
        }

        const unretweetBtn = findUnretweetButton(postEl, win);
        if (unretweetBtn) {
          if (!cfg.undoReposts) {
            markProcessed(postEl, key);
            state.stats.skipped += 1;
            ctx.addLog('info', `Skipped repost ${label}.`);
            ctx.emit();
            ctx.scrollByAmount(ctx.getRowAdvanceHeight(postEl, unretweetBtn, 120));
            return 'processed';
          }

          if (cfg.dryRun) {
            markProcessed(postEl, key);
            state.stats.undoneReposts += 1;
            state.message = `[Dry run] Simulated undo repost (${state.stats.undoneReposts})...`;
            ctx.addLog('info', `[Dry run] Would undo repost ${label}.`);
            ctx.emit();
            ctx.scrollByAmount(ctx.getRowAdvanceHeight(postEl, unretweetBtn, 120));
            const dryDelay = Math.min(ctx.computeActionDelayMs(cfg), 300);
            if (!(await ctx.interruptibleSleep(dryDelay, token))) return 'aborted';
            return 'processed';
          }

          ctx.scrollTargetIntoView(unretweetBtn);
          const settleMs = Math.min(100, cfg.scrollWaitMs);
          if (settleMs > 0) {
            if (!(await ctx.interruptibleSleep(settleMs, token))) return 'aborted';
          }

          if (typeof unretweetBtn.click === 'function') {
            unretweetBtn.click();
          }

          const repostProbe = await ctx.pollUntil(token, 2500, 100, () => {
            const confirmBtn = findUndoRepostConfirm(doc, win);
            if (confirmBtn) return { confirmBtn, directUndone: false };
            if (postEl.isConnected === false || !findUnretweetButton(postEl, win)) {
              return { confirmBtn: null, directUndone: true };
            }
            return null;
          });
          if (repostProbe.aborted || ctx.isStopped()) return 'aborted';

          const repostResult = repostProbe.result;
          if (repostResult && repostResult.confirmBtn) {
            if (typeof repostResult.confirmBtn.click === 'function') {
              repostResult.confirmBtn.click();
            }
            await ctx.pollUntil(token, 2000, 100, () =>
              postEl.isConnected === false || !findUndoRepostConfirm(doc, win) ? true : null
            );
            if (ctx.isStopped()) return 'aborted';

            markProcessed(postEl, key);
            state.stats.undoneReposts += 1;
            state.message = `Undid repost ${label} (${state.stats.undoneReposts} reposts undone).`;
            ctx.addLog('success', `Undid repost ${label}.`);
            ctx.emit();
          } else if (repostResult && repostResult.directUndone) {
            markProcessed(postEl, key);
            state.stats.undoneReposts += 1;
            state.message = `Undid repost ${label} (${state.stats.undoneReposts} reposts undone).`;
            ctx.addLog('success', `Undid repost ${label}.`);
            ctx.emit();
          } else {
            dismissOpenMenu(doc, win);
            markProcessed(postEl, key);
            state.stats.failed += 1;
            ctx.addLog('warn', `Could not confirm undo repost for ${label}; skipped.`);
            ctx.emit();
          }

          ctx.scrollByAmount(ctx.getRowAdvanceHeight(postEl, unretweetBtn, 120));
          if (!(await ctx.checkRateLimit())) return 'aborted';
          if (cfg.maxDeletes > 0 && state.stats.deleted + state.stats.undoneReposts >= cfg.maxDeletes) {
            return 'limit';
          }
          const waitMs = ctx.computeActionDelayMs(cfg);
          if (!(await ctx.interruptibleSleep(waitMs, token))) return 'aborted';
          return 'processed';
        }

        // Own post flow
        if (cfg.dryRun) {
          markProcessed(postEl, key);
          state.stats.deleted += 1;
          state.message = `[Dry run] Simulated delete (${state.stats.deleted})...`;
          ctx.addLog('info', `[Dry run] Would delete ${label}.`);
          ctx.emit();
          ctx.scrollByAmount(ctx.getRowAdvanceHeight(postEl, null, 120));
          const dryDelay = Math.min(ctx.computeActionDelayMs(cfg), 300);
          if (!(await ctx.interruptibleSleep(dryDelay, token))) return 'aborted';
          return 'processed';
        }

        const menuBtn = findPostMenuButton(postEl, win);
        if (!menuBtn) {
          markProcessed(postEl, key);
          state.stats.skipped += 1;
          ctx.addLog('info', `Skipped ${label} (no menu button found).`);
          ctx.emit();
          ctx.scrollByAmount(ctx.getRowAdvanceHeight(postEl, null, 120));
          return 'processed';
        }

        ctx.scrollTargetIntoView(menuBtn);
        const settleMs = Math.min(100, cfg.scrollWaitMs);
        if (settleMs > 0) {
          if (!(await ctx.interruptibleSleep(settleMs, token))) return 'aborted';
        }

        if (typeof menuBtn.click === 'function') {
          menuBtn.click();
        }

        const menuProbe = await ctx.pollUntil(token, 1500, 100, (elapsed) => {
          const deleteItem = findDeleteMenuItem(doc, win);
          if (deleteItem) return { deleteItem, noDeleteOption: false };
          if (elapsed >= 300 && isDropdownOpen(doc, win)) {
            return { deleteItem: null, noDeleteOption: true };
          }
          return null;
        });
        if (menuProbe.aborted || ctx.isStopped()) return 'aborted';

        const menuResult = menuProbe.result;
        if (!menuResult || !menuResult.deleteItem) {
          dismissOpenMenu(doc, win);
          markProcessed(postEl, key);
          state.stats.skipped += 1;
          ctx.addLog('info', `Skipped ${label} (no Delete option in menu).`);
          ctx.emit();
          ctx.scrollByAmount(ctx.getRowAdvanceHeight(postEl, menuBtn, 120));
          return 'processed';
        }

        const deleteItem = menuResult.deleteItem;
        if (typeof deleteItem.click === 'function') {
          deleteItem.click();
        }

        const confirmProbe = await ctx.pollUntil(token, 3000, 100, () => {
          const confirmBtn = findDeleteConfirmButton(doc, deleteItem, win);
          if (confirmBtn) return { confirmBtn, directDeleted: false };
          if (postEl.isConnected === false) return { confirmBtn: null, directDeleted: true };
          return null;
        });
        if (confirmProbe.aborted || ctx.isStopped()) return 'aborted';

        const confirmResult = confirmProbe.result;
        if (confirmResult && confirmResult.confirmBtn) {
          if (typeof confirmResult.confirmBtn.click === 'function') {
            confirmResult.confirmBtn.click();
          }
          await ctx.pollUntil(token, 2000, 100, () =>
            postEl.isConnected === false || !findDeleteConfirmButton(doc, deleteItem, win) ? true : null
          );
          if (ctx.isStopped()) return 'aborted';

          markProcessed(postEl, key);
          state.stats.deleted += 1;
          state.message = `Deleted post (${state.stats.deleted} total).`;
          ctx.addLog('success', `Deleted ${label}.`);
          ctx.emit();
        } else if (confirmResult && confirmResult.directDeleted) {
          markProcessed(postEl, key);
          state.stats.deleted += 1;
          state.message = `Deleted post (${state.stats.deleted} total).`;
          ctx.addLog('success', `Deleted ${label}.`);
          ctx.emit();
        } else {
          markProcessed(postEl, key);
          state.stats.failed += 1;
          ctx.addLog('warn', `No delete confirmation appeared for ${label}; skipped.`);
          ctx.emit();
        }

        ctx.scrollByAmount(ctx.getRowAdvanceHeight(postEl, menuBtn, 120));
        if (!(await ctx.checkRateLimit())) return 'aborted';
        if (cfg.maxDeletes > 0 && state.stats.deleted + state.stats.undoneReposts >= cfg.maxDeletes) {
          return 'limit';
        }

        const waitMs = ctx.computeActionDelayMs(cfg);
        if (!(await ctx.interruptibleSleep(waitMs, token))) return 'aborted';
        return 'processed';
      },
    });
  }

  /**
   * Creates the sequential follow-back controller for X Followers pages.
   */
  function createFollowBackController(deps = {}) {
    return createLoopController(deps, {
      readyMessage: 'Ready on your Followers page.',
      invalidUrlError: 'Open your X/Twitter Followers page (x.com/<handle>/followers) first.',
      navigatedAwayMsg: 'Stopped: navigated away from a Followers page.',
      startMessage: 'Following back accounts...',
      dryRunStartMessage: 'Dry run started (no accounts will be followed)...',
      startLog: 'Started following back.',
      dryRunLog: 'Started in Dry Run mode (no accounts will be followed).',
      resumeMessage: 'Resumed following back...',
      dryRunResumeMessage: 'Resumed dry run...',
      doneMessage: 'Finished! Reload the page to check if any followers remain.',
      scrollItemLabel: 'followers',
      initialStats: {
        followed: 0,
        skipped: 0,
        failed: 0,
      },
      defaultConfig: DEFAULT_FOLLOW_CONFIG,
      sanitizeConfig: sanitizeFollowConfig,
      isValidUrl: isFollowersPage,
      isLimitReached: (stats, cfg) => cfg.maxFollows > 0 && stats.followed >= cfg.maxFollows,
      limitReachedMsg: (cfg) => `Reached limit of ${cfg.maxFollows} follow backs.`,
      createSession: (cfg) => ({
        excludeSet: parseWhitelist(cfg.excludeHandles),
        processedKeys: new Set(),
        processedElements: new WeakSet(),
      }),
      processNext: async (rootEl, ctx) => {
        const { doc, win, token, cfg, state, session } = ctx;
        const getKey = (btn) => {
          const uid = typeof btn.getAttribute === 'function' ? btn.getAttribute('data-testid') || '' : '';
          if (uid) return uid;
          const info = extractUserInfo(btn);
          return info.handle ? `@${info.handle}` : '';
        };
        const isProcessed = (btn, key) =>
          session.processedElements.has(btn) || Boolean(key && session.processedKeys.has(key));
        const markProcessed = (btn, key) => {
          session.processedElements.add(btn);
          if (key) session.processedKeys.add(key);
        };

        const candidates = findFollowBackButtons(rootEl, doc, win);
        let button = null;
        for (const candidate of candidates) {
          if (!isProcessed(candidate, getKey(candidate))) {
            button = candidate;
            break;
          }
        }
        if (!button) return 'none';

        const info = extractUserInfo(button);
        const cell = findUserRow(button);
        const key = info.userId || (info.handle ? `@${info.handle}` : '');
        const label = info.handle ? `@${info.handle}` : info.userId || 'unknown user';

        if (info.handle && session.excludeSet.has(info.handle)) {
          markProcessed(button, key);
          state.stats.skipped += 1;
          ctx.addLog('info', `Skipped ${label} (excluded).`);
          ctx.emit();
          ctx.scrollByAmount(ctx.getRowAdvanceHeight(cell, button, 90));
          return 'processed';
        }

        if (cfg.dryRun) {
          markProcessed(button, key);
          state.stats.followed += 1;
          state.message = `[Dry run] Simulated follow (${state.stats.followed})...`;
          ctx.addLog('info', `[Dry run] Would follow ${label}.`);
          ctx.emit();
          ctx.scrollByAmount(ctx.getRowAdvanceHeight(cell, button, 90));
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
          isButtonFollowed(button, cell, info.userId, doc) ? true : null
        );
        if (followProbe.aborted || ctx.isStopped()) return 'aborted';

        if (followProbe.result) {
          markProcessed(button, key);
          state.stats.followed += 1;
          state.message = `Followed ${label} (${state.stats.followed} total).`;
          ctx.addLog('success', `Followed ${label}.`);
          ctx.emit();
        } else {
          markProcessed(button, key);
          state.stats.failed += 1;
          ctx.addLog('warn', `Follow button did not update for ${label}; skipped.`);
          ctx.emit();
        }

        ctx.scrollByAmount(ctx.getRowAdvanceHeight(cell, button, 100));

        if (!(await ctx.checkRateLimit())) return 'aborted';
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
    DEFAULT_DELETE_CONFIG,
    isFollowingPage,
    isFollowersPage,
    isProfilePostsPage,
    getProfileHandleFromUrl,
    parseWhitelist,
    parseExcludeKeywords,
    findUserRow,
    findUnfollowButtons,
    findFollowBackButtons,
    hasFollowsYouIndicator,
    extractUserInfo,
    detectRateLimit,
    findConfirmButton,
    isButtonUnfollowed,
    isButtonFollowed,
    findPostElements,
    getPostKey,
    findUnretweetButton,
    findUndoRepostConfirm,
    findPostMenuButton,
    findDeleteMenuItem,
    findDeleteConfirmButton,
    createUnfollowController,
    createFollowBackController,
    createDeletePostsController,
  };
});
