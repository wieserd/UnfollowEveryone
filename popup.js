(() => {
  'use strict';

  const IGEngine = window.IGUnfollowEngine;
  const X_STORAGE_KEY = 'xUnfollowSettings';
  const IG_STORAGE_KEY = 'igUnfollowSettings';
  const ACTIVE_STATUSES = new Set(['running', 'paused', 'rate_limited']);

  const DEFAULT_X_UNFOLLOW_SETTINGS = {
    delaySeconds: 1.5,
    maxUnfollows: 0,
    skipFollowers: true,
    dryRun: false,
    whitelist: '',
  };

  const DEFAULT_X_FOLLOW_SETTINGS = {
    delaySeconds: 1.5,
    maxFollows: 0,
    dryRun: false,
    excludeHandles: '',
  };

  const DEFAULT_X_DELETE_SETTINGS = {
    delaySeconds: 1.5,
    maxDeletes: 0,
    undoReposts: true,
    dryRun: false,
    excludeKeywords: '',
  };

  const DEFAULT_IG_UNFOLLOW_SETTINGS = {
    delaySeconds: 3.0,
    maxUnfollows: 0,
    dryRun: false,
    exceptions: [],
  };

  const DEFAULT_IG_FOLLOW_SETTINGS = {
    delaySeconds: 3.0,
    maxFollows: 0,
    dryRun: false,
  };

  const els = {
    appRoot: document.getElementById('appRoot'),
    headerSubtitle: document.getElementById('headerSubtitle'),
    statusBadge: document.getElementById('statusBadge'),
    tabPlatformX: document.getElementById('tabPlatformX'),
    tabPlatformInstagram: document.getElementById('tabPlatformInstagram'),
    xSubTabs: document.getElementById('xSubTabs'),
    igSubTabs: document.getElementById('igSubTabs'),
    tabUnfollow: document.getElementById('tabUnfollow'),
    tabFollow: document.getElementById('tabFollow'),
    tabDelete: document.getElementById('tabDelete'),
    tabIgUnfollow: document.getElementById('tabIgUnfollow'),
    tabIgFollow: document.getElementById('tabIgFollow'),
    contextBanner: document.getElementById('contextBanner'),
    contextMessage: document.getElementById('contextMessage'),
    openTargetBtn: document.getElementById('openTargetBtn'),
    statusMessageBox: document.getElementById('statusMessageBox'),
    statPrimary: document.getElementById('statPrimary'),
    statPrimaryLabel: document.getElementById('statPrimaryLabel'),
    statSecondary: document.getElementById('statSecondary'),
    statSecondaryLabel: document.getElementById('statSecondaryLabel'),
    statFailed: document.getElementById('statFailed'),
    idleControls: document.getElementById('idleControls'),
    startBtn: document.getElementById('startBtn'),
    confirmBar: document.getElementById('confirmBar'),
    confirmText: document.getElementById('confirmText'),
    confirmStartBtn: document.getElementById('confirmStartBtn'),
    cancelStartBtn: document.getElementById('cancelStartBtn'),
    activeControls: document.getElementById('activeControls'),
    pauseResumeBtn: document.getElementById('pauseResumeBtn'),
    stopBtn: document.getElementById('stopBtn'),
    unfollowSettingsCard: document.getElementById('unfollowSettingsCard'),
    delayInput: document.getElementById('delayInput'),
    maxUnfollowsInput: document.getElementById('maxUnfollowsInput'),
    skipFollowersInput: document.getElementById('skipFollowersInput'),
    dryRunInput: document.getElementById('dryRunInput'),
    whitelistInput: document.getElementById('whitelistInput'),
    followSettingsCard: document.getElementById('followSettingsCard'),
    followDelayInput: document.getElementById('followDelayInput'),
    followMaxInput: document.getElementById('followMaxInput'),
    followDryRunInput: document.getElementById('followDryRunInput'),
    followExcludeInput: document.getElementById('followExcludeInput'),
    deleteSettingsCard: document.getElementById('deleteSettingsCard'),
    delDelayInput: document.getElementById('delDelayInput'),
    delMaxDeletesInput: document.getElementById('delMaxDeletesInput'),
    delUndoRepostsInput: document.getElementById('delUndoRepostsInput'),
    delDryRunInput: document.getElementById('delDryRunInput'),
    delKeywordsInput: document.getElementById('delKeywordsInput'),
    igExceptionsCard: document.getElementById('igExceptionsCard'),
    igExceptionsTitle: document.getElementById('igExceptionsTitle'),
    igExceptionsCount: document.getElementById('igExceptionsCount'),
    igClearExceptionsBtn: document.getElementById('igClearExceptionsBtn'),
    igExceptionInput: document.getElementById('igExceptionInput'),
    igAddExceptionBtn: document.getElementById('igAddExceptionBtn'),
    igExceptionHint: document.getElementById('igExceptionHint'),
    igExceptionsList: document.getElementById('igExceptionsList'),
    igSettingsCard: document.getElementById('igSettingsCard'),
    igDelayInput: document.getElementById('igDelayInput'),
    igMaxUnfollowsInput: document.getElementById('igMaxUnfollowsInput'),
    igDryRunInput: document.getElementById('igDryRunInput'),
    igFollowSettingsCard: document.getElementById('igFollowSettingsCard'),
    igFollowDelayInput: document.getElementById('igFollowDelayInput'),
    igFollowMaxInput: document.getElementById('igFollowMaxInput'),
    igFollowDryRunInput: document.getElementById('igFollowDryRunInput'),
    clearLogBtn: document.getElementById('clearLogBtn'),
    logList: document.getElementById('logList'),
  };

  let activeTabId = null;
  let currentTabPlatform = null; // 'x' | 'instagram' | null
  let selectedPlatform = 'x'; // 'x' | 'instagram'
  let selectedXMode = 'unfollow'; // 'unfollow' | 'follow' | 'delete'
  let selectedIgMode = 'unfollow'; // 'unfollow' | 'follow'
  let userPickedTab = false;
  let confirmingStart = false;
  let lastXPayload = null;
  let lastIgPayload = null;
  let igExceptions = [];
  let hintTimer = null;

  function isXHostUrl(urlString) {
    if (typeof urlString !== 'string') return false;
    try {
      const parsed = new URL(urlString);
      const host = parsed.hostname.toLowerCase();
      return host === 'x.com' || host === 'www.x.com' || host === 'twitter.com' || host === 'www.twitter.com';
    } catch {
      return false;
    }
  }

  function isInstagramHostUrl(urlString) {
    if (IGEngine && typeof IGEngine.isInstagramHostUrl === 'function') {
      return IGEngine.isInstagramHostUrl(urlString);
    }
    if (typeof urlString !== 'string') return false;
    try {
      const parsed = new URL(urlString);
      const host = parsed.hostname.toLowerCase();
      return host === 'instagram.com' || host === 'www.instagram.com';
    } catch {
      return false;
    }
  }

  function getTabPlatform(urlString) {
    if (isXHostUrl(urlString)) return 'x';
    if (isInstagramHostUrl(urlString)) return 'instagram';
    return null;
  }

  function extractHandleFromXUrl(urlString) {
    if (typeof urlString !== 'string') return '';
    try {
      const parsed = new URL(urlString);
      const seg = parsed.pathname.replace(/\/+$/, '').split('/').filter(Boolean)[0] || '';
      if (
        /^[A-Za-z0-9_]{1,15}$/.test(seg) &&
        !['i', 'home', 'explore', 'notifications', 'messages', 'settings', 'search'].includes(seg.toLowerCase())
      ) {
        return seg;
      }
      return '';
    } catch {
      return '';
    }
  }

  function normalizeIgExceptions(input) {
    if (IGEngine && typeof IGEngine.parseExceptionList === 'function') {
      return IGEngine.parseExceptionList(input);
    }
    return [];
  }

  function clampNumber(raw, min, max, fallback) {
    const val = parseFloat(raw);
    return Number.isFinite(val) ? Math.min(max, Math.max(min, val)) : fallback;
  }

  function readXSettingsFromForm() {
    const maxUnfollows = parseInt(els.maxUnfollowsInput.value, 10);
    const maxFollows = parseInt(els.followMaxInput.value, 10);
    const maxDeletes = parseInt(els.delMaxDeletesInput.value, 10);
    return {
      unfollow: {
        delaySeconds: clampNumber(els.delayInput.value, 0.5, 15, DEFAULT_X_UNFOLLOW_SETTINGS.delaySeconds),
        maxUnfollows: Number.isFinite(maxUnfollows) && maxUnfollows > 0 ? maxUnfollows : 0,
        skipFollowers: Boolean(els.skipFollowersInput.checked),
        dryRun: Boolean(els.dryRunInput.checked),
        whitelist: els.whitelistInput.value || '',
      },
      follow: {
        delaySeconds: clampNumber(els.followDelayInput.value, 0.5, 15, DEFAULT_X_FOLLOW_SETTINGS.delaySeconds),
        maxFollows: Number.isFinite(maxFollows) && maxFollows > 0 ? maxFollows : 0,
        dryRun: Boolean(els.followDryRunInput.checked),
        excludeHandles: els.followExcludeInput.value || '',
      },
      delete: {
        delaySeconds: clampNumber(els.delDelayInput.value, 0.5, 15, DEFAULT_X_DELETE_SETTINGS.delaySeconds),
        maxDeletes: Number.isFinite(maxDeletes) && maxDeletes > 0 ? maxDeletes : 0,
        undoReposts: Boolean(els.delUndoRepostsInput.checked),
        dryRun: Boolean(els.delDryRunInput.checked),
        excludeKeywords: els.delKeywordsInput.value || '',
      },
    };
  }

  function readIgSettingsFromForm() {
    const maxUnfollows = parseInt(els.igMaxUnfollowsInput.value, 10);
    const maxFollows = parseInt(els.igFollowMaxInput.value, 10);
    return {
      exceptions: igExceptions.slice(),
      unfollow: {
        delaySeconds: clampNumber(els.igDelayInput.value, 1, 30, DEFAULT_IG_UNFOLLOW_SETTINGS.delaySeconds),
        maxUnfollows: Number.isFinite(maxUnfollows) && maxUnfollows > 0 ? maxUnfollows : 0,
        dryRun: Boolean(els.igDryRunInput.checked),
        exceptions: igExceptions.slice(),
      },
      follow: {
        delaySeconds: clampNumber(els.igFollowDelayInput.value, 1, 30, DEFAULT_IG_FOLLOW_SETTINGS.delaySeconds),
        maxFollows: Number.isFinite(maxFollows) && maxFollows > 0 ? maxFollows : 0,
        dryRun: Boolean(els.igFollowDryRunInput.checked),
        exceptions: igExceptions.slice(),
      },
    };
  }

  function applyXSettingsToForm(raw) {
    const isNested = raw && (raw.unfollow || raw.follow || raw.delete);
    const unfollow = { ...DEFAULT_X_UNFOLLOW_SETTINGS, ...(isNested ? raw.unfollow : raw || {}) };
    const follow = { ...DEFAULT_X_FOLLOW_SETTINGS, ...(isNested && raw.follow ? raw.follow : {}) };
    const del = { ...DEFAULT_X_DELETE_SETTINGS, ...(isNested && raw.delete ? raw.delete : {}) };

    els.delayInput.value = String(unfollow.delaySeconds);
    els.maxUnfollowsInput.value = String(unfollow.maxUnfollows);
    els.skipFollowersInput.checked = Boolean(unfollow.skipFollowers);
    els.dryRunInput.checked = Boolean(unfollow.dryRun);
    els.whitelistInput.value = unfollow.whitelist || '';

    els.followDelayInput.value = String(follow.delaySeconds);
    els.followMaxInput.value = String(follow.maxFollows);
    els.followDryRunInput.checked = Boolean(follow.dryRun);
    els.followExcludeInput.value = follow.excludeHandles || '';

    els.delDelayInput.value = String(del.delaySeconds);
    els.delMaxDeletesInput.value = String(del.maxDeletes);
    els.delUndoRepostsInput.checked = Boolean(del.undoReposts);
    els.delDryRunInput.checked = Boolean(del.dryRun);
    els.delKeywordsInput.value = del.excludeKeywords || '';
  }

  function applyIgSettingsToForm(raw) {
    const isNested = raw && (raw.unfollow || raw.follow);
    const unfollow = { ...DEFAULT_IG_UNFOLLOW_SETTINGS, ...(isNested ? raw.unfollow : raw || {}) };
    const follow = { ...DEFAULT_IG_FOLLOW_SETTINGS, ...(isNested && raw.follow ? raw.follow : {}) };
    const sharedExceptions = raw && Array.isArray(raw.exceptions) ? raw.exceptions : unfollow.exceptions;

    els.igDelayInput.value = String(unfollow.delaySeconds);
    els.igMaxUnfollowsInput.value = String(unfollow.maxUnfollows);
    els.igDryRunInput.checked = Boolean(unfollow.dryRun);

    els.igFollowDelayInput.value = String(follow.delaySeconds);
    els.igFollowMaxInput.value = String(follow.maxFollows);
    els.igFollowDryRunInput.checked = Boolean(follow.dryRun);

    igExceptions = normalizeIgExceptions(sharedExceptions);
    renderIgExceptions();
  }

  async function saveXSettings() {
    const settings = readXSettingsFromForm();
    try {
      await chrome.storage.local.set({ [X_STORAGE_KEY]: settings });
    } catch {
      // Ignore storage errors.
    }
    return settings;
  }

  async function saveIgSettings() {
    const settings = readIgSettingsFromForm();
    try {
      await chrome.storage.local.set({ [IG_STORAGE_KEY]: settings });
    } catch {
      // Ignore storage errors.
    }
    return settings;
  }

  async function loadAllSettings() {
    try {
      const data = await chrome.storage.local.get([X_STORAGE_KEY, IG_STORAGE_KEY]);
      applyXSettingsToForm(data[X_STORAGE_KEY]);
      applyIgSettingsToForm(data[IG_STORAGE_KEY]);
    } catch {
      applyXSettingsToForm(null);
      applyIgSettingsToForm(null);
    }
  }

  function showIgHint(text, type = 'info') {
    if (hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }
    if (!text) {
      els.igExceptionHint.textContent = '';
      els.igExceptionHint.className = 'hint-text hidden';
      return;
    }
    els.igExceptionHint.textContent = text;
    els.igExceptionHint.className = `hint-text ${type}`;
    hintTimer = setTimeout(() => {
      els.igExceptionHint.classList.add('hidden');
    }, 2800);
  }

  function renderIgExceptions() {
    els.igExceptionsCount.textContent = String(igExceptions.length);
    els.igClearExceptionsBtn.classList.toggle('hidden', igExceptions.length === 0);

    els.igExceptionsList.textContent = '';
    if (igExceptions.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'chip-empty';
      empty.textContent = 'No exceptions added yet.';
      els.igExceptionsList.appendChild(empty);
      return;
    }

    for (const username of igExceptions) {
      const chip = document.createElement('span');
      chip.className = 'chip';

      const text = document.createElement('span');
      text.textContent = `@${username}`;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'chip-remove';
      removeBtn.title = `Remove @${username}`;
      removeBtn.setAttribute('aria-label', `Remove @${username}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        void removeIgException(username);
      });

      chip.append(text, removeBtn);
      els.igExceptionsList.appendChild(chip);
    }
  }

  async function syncIgExceptionsChange() {
    renderIgExceptions();
    const settings = await saveIgSettings();
    if (currentTabPlatform === 'instagram') {
      const response = await sendToActiveTab('instagram', {
        type: 'UPDATE_EXCEPTIONS',
        exceptions: settings.exceptions,
      });
      if (response && response.state) {
        lastIgPayload = response.state;
        if (selectedPlatform === 'instagram') renderActiveMode();
      }
    }
  }

  async function addIgExceptionsFromInput() {
    const raw = els.igExceptionInput.value || '';
    if (!raw.trim()) {
      showIgHint('Enter a @username, list, or profile URL.', 'error');
      return;
    }

    const parsed = normalizeIgExceptions(raw);
    if (parsed.length === 0) {
      showIgHint('No valid Instagram username found.', 'error');
      return;
    }

    const existing = new Set(igExceptions);
    const added = [];
    for (const username of parsed) {
      if (!existing.has(username)) {
        existing.add(username);
        igExceptions.push(username);
        added.push(username);
      }
    }

    els.igExceptionInput.value = '';

    if (added.length === 0) {
      showIgHint('Already in exceptions.', 'info');
      return;
    }

    showIgHint(
      added.length === 1 ? `Added @${added[0]} to exceptions.` : `Added ${added.length} exceptions.`,
      'success'
    );
    await syncIgExceptionsChange();
  }

  async function removeIgException(username) {
    const next = igExceptions.filter((item) => item !== username);
    if (next.length === igExceptions.length) return;
    igExceptions = next;
    showIgHint(`Removed @${username}.`, 'info');
    await syncIgExceptionsChange();
  }

  async function clearAllIgExceptions() {
    if (igExceptions.length === 0) return;
    igExceptions = [];
    showIgHint('Cleared all exceptions.', 'info');
    await syncIgExceptionsChange();
  }

  async function getActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs && tabs.length > 0 ? tabs[0] : null;
  }

  async function sendToActiveTab(expectedPlatform, message) {
    const tab = await getActiveTab();
    if (!tab || typeof tab.id !== 'number') {
      currentTabPlatform = null;
      return { ok: false, wrongPlatform: true, actualPlatform: null };
    }
    activeTabId = tab.id;
    currentTabPlatform = getTabPlatform(tab.url);

    if (expectedPlatform && currentTabPlatform !== expectedPlatform) {
      return { ok: false, wrongPlatform: true, actualPlatform: currentTabPlatform, url: tab.url || '' };
    }

    const files =
      currentTabPlatform === 'instagram'
        ? ['instagram-engine.js', 'instagram-content.js']
        : ['engine.js', 'content.js'];

    const isStaleResponse = (resp) => {
      if (!resp) return true;
      if (message.type === 'GET_STATE' && resp.ok && resp.state) {
        if (currentTabPlatform === 'x' && !('onFollowersPage' in resp.state)) return true;
        if (currentTabPlatform === 'instagram' && !('onFollowersList' in resp.state)) return true;
      }
      return false;
    };

    try {
      const response = await chrome.tabs.sendMessage(tab.id, message);
      if (!isStaleResponse(response)) {
        return response;
      }
    } catch {
      // Fall through to inject scripts and retry once.
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files,
      });
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Unable to connect to page.' };
    }
  }

  function setSettingsDisabled(platform, mode, disabled) {
    if (platform === 'instagram') {
      if (mode === 'follow') {
        els.igFollowDelayInput.disabled = disabled;
        els.igFollowMaxInput.disabled = disabled;
        els.igFollowDryRunInput.disabled = disabled;
      } else {
        els.igDelayInput.disabled = disabled;
        els.igMaxUnfollowsInput.disabled = disabled;
        els.igDryRunInput.disabled = disabled;
      }
      return;
    }

    if (mode === 'follow') {
      els.followDelayInput.disabled = disabled;
      els.followMaxInput.disabled = disabled;
      els.followDryRunInput.disabled = disabled;
      els.followExcludeInput.disabled = disabled;
    } else if (mode === 'delete') {
      els.delDelayInput.disabled = disabled;
      els.delMaxDeletesInput.disabled = disabled;
      els.delUndoRepostsInput.disabled = disabled;
      els.delDryRunInput.disabled = disabled;
      els.delKeywordsInput.disabled = disabled;
    } else {
      els.delayInput.disabled = disabled;
      els.maxUnfollowsInput.disabled = disabled;
      els.skipFollowersInput.disabled = disabled;
      els.dryRunInput.disabled = disabled;
      els.whitelistInput.disabled = disabled;
    }
  }

  function renderLogs(logs) {
    els.logList.textContent = '';
    if (!Array.isArray(logs) || logs.length === 0) {
      const li = document.createElement('li');
      li.className = 'log-empty';
      li.textContent = 'No activity yet.';
      els.logList.appendChild(li);
      return;
    }

    const recent = logs.slice().reverse();
    for (const entry of recent) {
      const li = document.createElement('li');
      li.className = `log-item ${entry.level || 'info'}`;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'log-time';
      timeSpan.textContent = entry.time || '';

      const textSpan = document.createElement('span');
      textSpan.className = 'log-text';
      textSpan.textContent = entry.text || '';

      li.append(timeSpan, textSpan);
      els.logList.appendChild(li);
    }
  }

  function syncModeSelection(platform, subMode) {
    selectedPlatform = platform === 'instagram' ? 'instagram' : 'x';
    if (selectedPlatform === 'instagram') {
      if (subMode === 'unfollow' || subMode === 'follow') {
        selectedIgMode = subMode;
      }
    } else if (subMode === 'unfollow' || subMode === 'follow' || subMode === 'delete') {
      selectedXMode = subMode;
    }
  }

  function updateTabChrome() {
    const isIg = selectedPlatform === 'instagram';
    const isXUnfollow = !isIg && selectedXMode === 'unfollow';
    const isXFollow = !isIg && selectedXMode === 'follow';
    const isXDelete = !isIg && selectedXMode === 'delete';
    const isIgUnfollow = isIg && selectedIgMode === 'unfollow';
    const isIgFollow = isIg && selectedIgMode === 'follow';

    els.appRoot.classList.toggle('ig-theme', isIg);
    els.headerSubtitle.textContent = isIg ? 'Sequential Instagram Manager' : 'Sequential X / Twitter Manager';

    els.tabPlatformX.classList.toggle('active', !isIg);
    els.tabPlatformX.setAttribute('aria-selected', String(!isIg));
    els.tabPlatformInstagram.classList.toggle('active', isIg);
    els.tabPlatformInstagram.setAttribute('aria-selected', String(isIg));

    els.xSubTabs.classList.toggle('hidden', isIg);
    els.igSubTabs.classList.toggle('hidden', !isIg);

    els.tabUnfollow.classList.toggle('active', isXUnfollow);
    els.tabUnfollow.setAttribute('aria-selected', String(isXUnfollow));
    els.tabFollow.classList.toggle('active', isXFollow);
    els.tabFollow.setAttribute('aria-selected', String(isXFollow));
    els.tabDelete.classList.toggle('active', isXDelete);
    els.tabDelete.setAttribute('aria-selected', String(isXDelete));

    els.tabIgUnfollow.classList.toggle('active', isIgUnfollow);
    els.tabIgUnfollow.setAttribute('aria-selected', String(isIgUnfollow));
    els.tabIgFollow.classList.toggle('active', isIgFollow);
    els.tabIgFollow.setAttribute('aria-selected', String(isIgFollow));

    els.unfollowSettingsCard.classList.toggle('hidden', !isXUnfollow);
    els.followSettingsCard.classList.toggle('hidden', !isXFollow);
    els.deleteSettingsCard.classList.toggle('hidden', !isXDelete);

    els.igExceptionsCard.classList.toggle('hidden', !isIg);
    els.igExceptionsTitle.textContent = isIgFollow
      ? 'Exceptions (Skip Accounts)'
      : 'Exceptions (Do Not Unfollow)';
    els.igSettingsCard.classList.toggle('hidden', !isIgUnfollow);
    els.igFollowSettingsCard.classList.toggle('hidden', !isIgFollow);
  }

  function applyBadge(status, labelOverride) {
    const badgeLabels = {
      idle: 'Idle',
      running: 'Running',
      paused: 'Paused',
      rate_limited: 'Rate Limit',
      done: 'Done',
      stopped: 'Stopped',
    };
    els.statusBadge.textContent = labelOverride || badgeLabels[status] || status;
    els.statusBadge.className = `badge ${status === 'offline' ? 'idle' : status}`;
  }

  function renderModeLabelsAndStats(platform, mode, stats) {
    if (platform === 'instagram') {
      if (mode === 'follow') {
        els.statPrimaryLabel.textContent = 'Followed';
        els.statSecondaryLabel.textContent = 'Skipped';
        els.statPrimary.textContent = String(stats.followed || 0);
        els.statSecondary.textContent = String(stats.skippedExceptions || 0);
        els.statFailed.textContent = String(stats.failed || 0);
        els.startBtn.textContent = 'Start Following Back';
        els.confirmText.textContent = 'Follow back accounts in this Followers list?';
      } else {
        els.statPrimaryLabel.textContent = 'Unfollowed';
        els.statSecondaryLabel.textContent = 'Protected';
        els.statPrimary.textContent = String(stats.unfollowed || 0);
        els.statSecondary.textContent = String(stats.skippedExceptions || 0);
        els.statFailed.textContent = String(stats.failed || 0);
        els.startBtn.textContent = 'Start Unfollowing';
        els.confirmText.textContent = 'Unfollow accounts in this Following list?';
      }
      return;
    }

    if (mode === 'delete') {
      els.statPrimaryLabel.textContent = 'Deleted';
      els.statSecondaryLabel.textContent = 'Reposts';
      els.statPrimary.textContent = String(stats.deleted || 0);
      els.statSecondary.textContent = String(stats.undoneReposts || 0);
      els.statFailed.textContent = String(stats.failed || 0);
      els.startBtn.textContent = 'Start Deleting Posts';
      els.confirmText.textContent = 'Permanently delete posts on this profile?';
    } else if (mode === 'follow') {
      els.statPrimaryLabel.textContent = 'Followed';
      els.statSecondaryLabel.textContent = 'Skipped';
      els.statPrimary.textContent = String(stats.followed || 0);
      els.statSecondary.textContent = String(stats.skipped || 0);
      els.statFailed.textContent = String(stats.failed || 0);
      els.startBtn.textContent = 'Start Following Back';
      els.confirmText.textContent = 'Follow back accounts on this list?';
    } else {
      const skippedTotal = (stats.skippedWhitelist || 0) + (stats.skippedFollowers || 0);
      els.statPrimaryLabel.textContent = 'Unfollowed';
      els.statSecondaryLabel.textContent = 'Skipped';
      els.statPrimary.textContent = String(stats.unfollowed || 0);
      els.statSecondary.textContent = String(skippedTotal);
      els.statFailed.textContent = String(stats.failed || 0);
      els.startBtn.textContent = 'Start Unfollowing';
      els.confirmText.textContent = 'Unfollow accounts on this page?';
    }
  }

  function renderOfflineForSelectedMode() {
    updateTabChrome();
    const activeMode = selectedPlatform === 'instagram' ? selectedIgMode : selectedXMode;
    renderModeLabelsAndStats(selectedPlatform, activeMode, {});
    applyBadge('offline', 'Offline');

    els.contextBanner.classList.remove('hidden');
    if (selectedPlatform === 'instagram') {
      els.contextMessage.textContent =
        selectedIgMode === 'follow'
          ? 'Open instagram.com, go to your profile, and open your Followers list.'
          : 'Open instagram.com, go to your profile, and open your Following list.';
      els.openTargetBtn.textContent = 'Open Instagram';
      els.statusMessageBox.textContent = 'Not connected to an Instagram tab.';
    } else if (selectedXMode === 'delete') {
      els.contextMessage.textContent = 'Open x.com/USERNAME on your profile page to delete posts.';
      els.openTargetBtn.textContent = 'Open X';
      els.statusMessageBox.textContent = 'Not connected to an X / Twitter tab.';
    } else if (selectedXMode === 'follow') {
      els.contextMessage.textContent = 'Open x.com/<handle>/followers to follow back your followers.';
      els.openTargetBtn.textContent = 'Open My Followers Page';
      els.statusMessageBox.textContent = 'Not connected to an X / Twitter tab.';
    } else {
      els.contextMessage.textContent = 'Open x.com or twitter.com on your Following page to unfollow.';
      els.openTargetBtn.textContent = 'Open My Following Page';
      els.statusMessageBox.textContent = 'Not connected to an X / Twitter tab.';
    }

    confirmingStart = false;
    els.startBtn.disabled = true;
    els.activeControls.classList.add('hidden');
    els.confirmBar.classList.add('hidden');
    els.idleControls.classList.remove('hidden');
    setSettingsDisabled(selectedPlatform, activeMode, false);
    renderLogs([]);
  }

  function renderActiveMode() {
    updateTabChrome();

    if (selectedPlatform === 'instagram') {
      if (currentTabPlatform !== 'instagram' || !lastIgPayload) {
        renderOfflineForSelectedMode();
        return;
      }

      const payload = lastIgPayload;
      const unfollowState = payload.unfollow || { status: 'idle', stats: {}, logs: [] };
      const followState = payload.follow || { status: 'idle', stats: {}, logs: [] };
      const modeState = selectedIgMode === 'follow' ? followState : unfollowState;
      const otherState = selectedIgMode === 'follow' ? unfollowState : followState;
      const otherActive = ACTIVE_STATUSES.has(otherState.status);

      const status = modeState.status || 'idle';
      const stats = modeState.stats || {};
      const isActive = ACTIVE_STATUSES.has(status);
      const onValidList =
        selectedIgMode === 'follow' ? Boolean(payload.onFollowersList) : Boolean(payload.onFollowingList);

      renderModeLabelsAndStats('instagram', selectedIgMode, stats);
      applyBadge(status);
      els.statusMessageBox.textContent = modeState.message || '';
      setSettingsDisabled('instagram', selectedIgMode, isActive);

      if (!onValidList && !isActive) {
        els.contextBanner.classList.remove('hidden');
        if (selectedIgMode === 'follow') {
          els.contextMessage.textContent = 'Open your profile and click "Followers" to open your Followers list.';
          els.openTargetBtn.textContent = 'Open Followers List';
        } else {
          els.contextMessage.textContent = 'Open your profile and click "Following" to open your Following list.';
          els.openTargetBtn.textContent = 'Open Following List';
        }
        els.startBtn.disabled = true;
      } else {
        els.contextBanner.classList.add('hidden');
        els.startBtn.disabled = otherActive;
      }

      if (isActive) {
        confirmingStart = false;
        els.idleControls.classList.add('hidden');
        els.confirmBar.classList.add('hidden');
        els.activeControls.classList.remove('hidden');
        els.pauseResumeBtn.textContent = status === 'running' ? 'Pause' : 'Resume';
      } else if (confirmingStart) {
        els.activeControls.classList.add('hidden');
        els.idleControls.classList.add('hidden');
        els.confirmBar.classList.remove('hidden');
      } else {
        els.activeControls.classList.add('hidden');
        els.confirmBar.classList.add('hidden');
        els.idleControls.classList.remove('hidden');
      }

      renderLogs(modeState.logs);
      return;
    }

    // X / Twitter modes ('unfollow', 'follow', 'delete')
    if (currentTabPlatform !== 'x' || !lastXPayload) {
      renderOfflineForSelectedMode();
      return;
    }

    const payload = lastXPayload;
    const states = {
      unfollow: payload.unfollow || { status: 'idle', stats: {}, logs: [] },
      follow: payload.follow || { status: 'idle', stats: {}, logs: [] },
      delete: payload.delete || { status: 'idle', stats: {}, logs: [] },
    };
    const modeState = states[selectedXMode];
    const otherActive = Object.entries(states).some(
      ([key, st]) => key !== selectedXMode && ACTIVE_STATUSES.has(st.status)
    );

    const status = modeState.status || 'idle';
    const stats = modeState.stats || {};
    const isActive = ACTIVE_STATUSES.has(status);

    renderModeLabelsAndStats('x', selectedXMode, stats);
    applyBadge(status);
    els.statusMessageBox.textContent = modeState.message || '';
    setSettingsDisabled('x', selectedXMode, isActive);

    let onValidPage = false;
    if (selectedXMode === 'delete') onValidPage = Boolean(payload.onProfilePostsPage);
    else if (selectedXMode === 'follow') onValidPage = Boolean(payload.onFollowersPage);
    else onValidPage = Boolean(payload.onFollowingPage);

    if (!onValidPage && !isActive) {
      els.contextBanner.classList.remove('hidden');
      if (selectedXMode === 'delete') {
        els.contextMessage.textContent = 'Navigate to your X / Twitter profile page (x.com/USERNAME).';
        els.openTargetBtn.textContent = 'Open My Profile';
      } else if (selectedXMode === 'follow') {
        els.contextMessage.textContent = 'Navigate to your X / Twitter Followers page (x.com/<handle>/followers).';
        els.openTargetBtn.textContent = 'Open My Followers Page';
      } else {
        els.contextMessage.textContent = 'Navigate to your X / Twitter Following page (x.com/<handle>/following).';
        els.openTargetBtn.textContent = 'Open My Following Page';
      }
      els.startBtn.disabled = true;
    } else {
      els.contextBanner.classList.add('hidden');
      els.startBtn.disabled = otherActive;
    }

    if (isActive) {
      confirmingStart = false;
      els.idleControls.classList.add('hidden');
      els.confirmBar.classList.add('hidden');
      els.activeControls.classList.remove('hidden');
      els.pauseResumeBtn.textContent = status === 'running' ? 'Pause' : 'Resume';
    } else if (confirmingStart) {
      els.activeControls.classList.add('hidden');
      els.idleControls.classList.add('hidden');
      els.confirmBar.classList.remove('hidden');
    } else {
      els.activeControls.classList.add('hidden');
      els.confirmBar.classList.add('hidden');
      els.idleControls.classList.remove('hidden');
    }

    renderLogs(modeState.logs);
  }

  function handlePlatformPayload(payload) {
    if (!payload) return;

    if (payload.platform === 'instagram') {
      currentTabPlatform = 'instagram';
      lastIgPayload = payload;
      const unfollowState = payload.unfollow || {};
      const followState = payload.follow || {};

      if (!userPickedTab) {
        if (ACTIVE_STATUSES.has(followState.status)) {
          syncModeSelection('instagram', 'follow');
        } else if (ACTIVE_STATUSES.has(unfollowState.status)) {
          syncModeSelection('instagram', 'unfollow');
        } else if (payload.onFollowersList && !payload.onFollowingList) {
          syncModeSelection('instagram', 'follow');
        } else {
          syncModeSelection('instagram', 'unfollow');
        }
      }
      renderActiveMode();
      return;
    }

    currentTabPlatform = 'x';
    lastXPayload = payload;
    const unfollowState = payload.unfollow || {};
    const followState = payload.follow || {};
    const deleteState = payload.delete || {};

    if (!userPickedTab) {
      if (ACTIVE_STATUSES.has(deleteState.status)) {
        syncModeSelection('x', 'delete');
      } else if (ACTIVE_STATUSES.has(followState.status)) {
        syncModeSelection('x', 'follow');
      } else if (ACTIVE_STATUSES.has(unfollowState.status)) {
        syncModeSelection('x', 'unfollow');
      } else if (payload.onFollowersPage) {
        syncModeSelection('x', 'follow');
      } else if (payload.onProfilePostsPage && !payload.onFollowingPage) {
        syncModeSelection('x', 'delete');
      } else {
        syncModeSelection('x', 'unfollow');
      }
    }
    renderActiveMode();
  }

  async function startExecution() {
    confirmingStart = false;
    els.confirmBar.classList.add('hidden');

    if (selectedPlatform === 'instagram') {
      const allIg = await saveIgSettings();
      const config = selectedIgMode === 'follow' ? allIg.follow : allIg.unfollow;
      const response = await sendToActiveTab('instagram', {
        type: 'START',
        mode: selectedIgMode,
        config,
      });
      if (response && response.state) {
        handlePlatformPayload(response.state);
      }
      if (response && response.error) {
        els.statusMessageBox.textContent = response.error;
      }
      return;
    }

    const allXSettings = await saveXSettings();
    const config = allXSettings[selectedXMode];
    const response = await sendToActiveTab('x', { type: 'START', mode: selectedXMode, config });
    if (response && response.state) {
      handlePlatformPayload(response.state);
    }
    if (response && response.error) {
      els.statusMessageBox.textContent = response.error;
    }
  }

  function wireEvents() {
    const selectTab = (platform, subMode) => {
      userPickedTab = true;
      confirmingStart = false;
      syncModeSelection(platform, subMode);
      els.confirmBar.classList.add('hidden');
      renderActiveMode();
    };

    els.tabPlatformX.addEventListener('click', () => selectTab('x'));
    els.tabPlatformInstagram.addEventListener('click', () => selectTab('instagram'));
    els.tabUnfollow.addEventListener('click', () => selectTab('x', 'unfollow'));
    els.tabFollow.addEventListener('click', () => selectTab('x', 'follow'));
    els.tabDelete.addEventListener('click', () => selectTab('x', 'delete'));
    els.tabIgUnfollow.addEventListener('click', () => selectTab('instagram', 'unfollow'));
    els.tabIgFollow.addEventListener('click', () => selectTab('instagram', 'follow'));

    const xSettingInputs = [
      els.delayInput,
      els.maxUnfollowsInput,
      els.skipFollowersInput,
      els.dryRunInput,
      els.whitelistInput,
      els.followDelayInput,
      els.followMaxInput,
      els.followDryRunInput,
      els.followExcludeInput,
      els.delDelayInput,
      els.delMaxDeletesInput,
      els.delUndoRepostsInput,
      els.delDryRunInput,
      els.delKeywordsInput,
    ];
    for (const input of xSettingInputs) {
      input.addEventListener('change', () => {
        void saveXSettings();
      });
    }

    const igSettingInputs = [
      els.igDelayInput,
      els.igMaxUnfollowsInput,
      els.igDryRunInput,
      els.igFollowDelayInput,
      els.igFollowMaxInput,
      els.igFollowDryRunInput,
    ];
    for (const input of igSettingInputs) {
      input.addEventListener('change', () => {
        void saveIgSettings();
      });
    }

    els.igAddExceptionBtn.addEventListener('click', () => {
      void addIgExceptionsFromInput();
    });

    els.igExceptionInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void addIgExceptionsFromInput();
      }
    });

    els.igClearExceptionsBtn.addEventListener('click', () => {
      void clearAllIgExceptions();
    });

    els.openTargetBtn.addEventListener('click', async () => {
      const tab = await getActiveTab();

      if (selectedPlatform === 'instagram') {
        if (!tab || typeof tab.id !== 'number' || !isInstagramHostUrl(tab.url)) {
          await chrome.tabs.create({ url: 'https://www.instagram.com/' });
          window.close();
          return;
        }
        const msgType = selectedIgMode === 'follow' ? 'OPEN_FOLLOWERS' : 'OPEN_FOLLOWING';
        const response = await sendToActiveTab('instagram', { type: msgType });
        if (response && response.ok && response.state) {
          handlePlatformPayload(response.state);
        } else if (response && response.message) {
          els.statusMessageBox.textContent = response.message;
        }
        return;
      }

      const handle = tab && tab.url ? extractHandleFromXUrl(tab.url) : '';
      let targetUrl = handle ? `https://x.com/${handle}/following` : 'https://x.com/following';
      if (selectedXMode === 'follow') {
        targetUrl = handle ? `https://x.com/${handle}/followers` : 'https://x.com/followers';
      } else if (selectedXMode === 'delete') {
        targetUrl = handle ? `https://x.com/${handle}` : 'https://x.com';
      }

      if (tab && typeof tab.id === 'number' && isXHostUrl(tab.url)) {
        await chrome.tabs.update(tab.id, { url: targetUrl });
      } else {
        await chrome.tabs.create({ url: targetUrl });
      }
      window.close();
    });

    els.startBtn.addEventListener('click', () => {
      let isDryRun = false;
      if (selectedPlatform === 'instagram') {
        isDryRun = selectedIgMode === 'follow' ? els.igFollowDryRunInput.checked : els.igDryRunInput.checked;
      } else if (selectedXMode === 'follow') {
        isDryRun = els.followDryRunInput.checked;
      } else if (selectedXMode === 'delete') {
        isDryRun = els.delDryRunInput.checked;
      } else {
        isDryRun = els.dryRunInput.checked;
      }

      if (isDryRun) {
        void startExecution();
      } else {
        confirmingStart = true;
        els.idleControls.classList.add('hidden');
        els.confirmBar.classList.remove('hidden');
      }
    });

    els.confirmStartBtn.addEventListener('click', () => {
      void startExecution();
    });

    els.cancelStartBtn.addEventListener('click', () => {
      confirmingStart = false;
      els.confirmBar.classList.add('hidden');
      els.idleControls.classList.remove('hidden');
    });

    async function sendModeAction(type) {
      if (selectedPlatform === 'instagram') {
        const response = await sendToActiveTab('instagram', { type, mode: selectedIgMode });
        if (response && response.state) handlePlatformPayload(response.state);
        return response;
      }
      const response = await sendToActiveTab('x', { type, mode: selectedXMode });
      if (response && response.state) handlePlatformPayload(response.state);
      return response;
    }

    els.pauseResumeBtn.addEventListener('click', () => {
      const action = els.pauseResumeBtn.textContent === 'Pause' ? 'PAUSE' : 'RESUME';
      void sendModeAction(action);
    });

    els.stopBtn.addEventListener('click', () => {
      void sendModeAction('STOP');
    });

    els.clearLogBtn.addEventListener('click', async () => {
      const response = await sendModeAction('RESET');
      if (!response || !response.state) {
        renderLogs([]);
      }
    });

    chrome.runtime.onMessage.addListener((message, sender) => {
      if (!message || message.type !== 'STATE_UPDATE') return;
      if (sender && sender.tab && activeTabId !== null && sender.tab.id !== activeTabId) {
        return;
      }
      handlePlatformPayload(message.state);
    });
  }

  async function syncFromActiveTab() {
    const tab = await getActiveTab();
    if (!tab || typeof tab.id !== 'number') {
      currentTabPlatform = null;
      renderActiveMode();
      return;
    }

    activeTabId = tab.id;
    currentTabPlatform = getTabPlatform(tab.url);

    if (!currentTabPlatform) {
      renderActiveMode();
      return;
    }

    const response = await sendToActiveTab(currentTabPlatform, { type: 'GET_STATE' });
    if (response && response.ok && response.state) {
      handlePlatformPayload(response.state);
    } else {
      renderActiveMode();
      if (response && response.error) {
        els.statusMessageBox.textContent = response.error;
      }
    }
  }

  async function init() {
    await loadAllSettings();
    const initialTab = await getActiveTab();
    if (initialTab && typeof initialTab.id === 'number') {
      activeTabId = initialTab.id;
      currentTabPlatform = getTabPlatform(initialTab.url);
      if (currentTabPlatform === 'instagram') {
        syncModeSelection('instagram', selectedIgMode);
      } else {
        syncModeSelection('x', selectedXMode);
      }
    }

    wireEvents();
    await syncFromActiveTab();

    let polling = false;
    const pollId = setInterval(() => {
      if (polling) return;
      polling = true;
      void syncFromActiveTab().finally(() => {
        polling = false;
      });
    }, 500);

    window.addEventListener('unload', () => {
      clearInterval(pollId);
    });
  }

  void init();
})();
