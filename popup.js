(() => {
  'use strict';

  const IGEngine = window.IGUnfollowEngine;
  const X_STORAGE_KEY = 'xUnfollowSettings';
  const IG_STORAGE_KEY = 'igUnfollowSettings';
  const ACTIVE_STATUSES = new Set(['running', 'paused', 'rate_limited']);

  const DEFAULT_X_UNFOLLOW_SETTINGS = {
    delaySeconds: 1.5,
    maxUnfollows: 0,
    skipFollowers: false,
    dryRun: false,
    whitelist: '',
  };

  const DEFAULT_X_DELETE_SETTINGS = {
    delaySeconds: 1.5,
    maxDeletes: 0,
    undoReposts: true,
    dryRun: false,
    excludeKeywords: '',
  };

  const DEFAULT_IG_SETTINGS = {
    delaySeconds: 3.0,
    maxUnfollows: 0,
    dryRun: false,
    exceptions: [],
  };

  const els = {
    appRoot: document.getElementById('appRoot'),
    headerSubtitle: document.getElementById('headerSubtitle'),
    statusBadge: document.getElementById('statusBadge'),
    tabUnfollow: document.getElementById('tabUnfollow'),
    tabDelete: document.getElementById('tabDelete'),
    tabInstagram: document.getElementById('tabInstagram'),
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
    deleteSettingsCard: document.getElementById('deleteSettingsCard'),
    delDelayInput: document.getElementById('delDelayInput'),
    delMaxDeletesInput: document.getElementById('delMaxDeletesInput'),
    delUndoRepostsInput: document.getElementById('delUndoRepostsInput'),
    delDryRunInput: document.getElementById('delDryRunInput'),
    delKeywordsInput: document.getElementById('delKeywordsInput'),
    igExceptionsCard: document.getElementById('igExceptionsCard'),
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
    clearLogBtn: document.getElementById('clearLogBtn'),
    logList: document.getElementById('logList'),
  };

  let activeTabId = null;
  let currentTabPlatform = null; // 'x' | 'instagram' | null
  let selectedMode = 'unfollow'; // 'unfollow' | 'delete' | 'instagram'
  let userPickedTab = false;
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
    const maxDeletes = parseInt(els.delMaxDeletesInput.value, 10);
    return {
      unfollow: {
        delaySeconds: clampNumber(els.delayInput.value, 0.5, 15, DEFAULT_X_UNFOLLOW_SETTINGS.delaySeconds),
        maxUnfollows: Number.isFinite(maxUnfollows) && maxUnfollows > 0 ? maxUnfollows : 0,
        skipFollowers: Boolean(els.skipFollowersInput.checked),
        dryRun: Boolean(els.dryRunInput.checked),
        whitelist: els.whitelistInput.value || '',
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
    return {
      delaySeconds: clampNumber(els.igDelayInput.value, 1, 30, DEFAULT_IG_SETTINGS.delaySeconds),
      maxUnfollows: Number.isFinite(maxUnfollows) && maxUnfollows > 0 ? maxUnfollows : 0,
      dryRun: Boolean(els.igDryRunInput.checked),
      exceptions: igExceptions.slice(),
    };
  }

  function applyXSettingsToForm(raw) {
    const isNested = raw && (raw.unfollow || raw.delete);
    const unfollow = { ...DEFAULT_X_UNFOLLOW_SETTINGS, ...(isNested ? raw.unfollow : raw || {}) };
    const del = { ...DEFAULT_X_DELETE_SETTINGS, ...(isNested && raw.delete ? raw.delete : {}) };

    els.delayInput.value = String(unfollow.delaySeconds);
    els.maxUnfollowsInput.value = String(unfollow.maxUnfollows);
    els.skipFollowersInput.checked = Boolean(unfollow.skipFollowers);
    els.dryRunInput.checked = Boolean(unfollow.dryRun);
    els.whitelistInput.value = unfollow.whitelist || '';

    els.delDelayInput.value = String(del.delaySeconds);
    els.delMaxDeletesInput.value = String(del.maxDeletes);
    els.delUndoRepostsInput.checked = Boolean(del.undoReposts);
    els.delDryRunInput.checked = Boolean(del.dryRun);
    els.delKeywordsInput.value = del.excludeKeywords || '';
  }

  function applyIgSettingsToForm(raw) {
    const merged = { ...DEFAULT_IG_SETTINGS, ...(raw || {}) };
    els.igDelayInput.value = String(merged.delaySeconds);
    els.igMaxUnfollowsInput.value = String(merged.maxUnfollows);
    els.igDryRunInput.checked = Boolean(merged.dryRun);
    igExceptions = normalizeIgExceptions(merged.exceptions);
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
        if (selectedMode === 'instagram') renderActiveMode();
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

    try {
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch {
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
  }

  function setSettingsDisabled(mode, disabled) {
    if (mode === 'unfollow') {
      els.delayInput.disabled = disabled;
      els.maxUnfollowsInput.disabled = disabled;
      els.skipFollowersInput.disabled = disabled;
      els.dryRunInput.disabled = disabled;
      els.whitelistInput.disabled = disabled;
    } else if (mode === 'delete') {
      els.delDelayInput.disabled = disabled;
      els.delMaxDeletesInput.disabled = disabled;
      els.delUndoRepostsInput.disabled = disabled;
      els.delDryRunInput.disabled = disabled;
      els.delKeywordsInput.disabled = disabled;
    } else {
      els.igDelayInput.disabled = disabled;
      els.igMaxUnfollowsInput.disabled = disabled;
      els.igDryRunInput.disabled = disabled;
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

  function updateTabChrome() {
    const isUnfollow = selectedMode === 'unfollow';
    const isDelete = selectedMode === 'delete';
    const isIg = selectedMode === 'instagram';

    els.appRoot.classList.toggle('ig-theme', isIg);
    els.headerSubtitle.textContent = isIg ? 'Sequential Instagram Manager' : 'Sequential X / Twitter Manager';

    els.tabUnfollow.classList.toggle('active', isUnfollow);
    els.tabUnfollow.setAttribute('aria-selected', String(isUnfollow));
    els.tabDelete.classList.toggle('active', isDelete);
    els.tabDelete.setAttribute('aria-selected', String(isDelete));
    els.tabInstagram.classList.toggle('active', isIg);
    els.tabInstagram.setAttribute('aria-selected', String(isIg));

    els.unfollowSettingsCard.classList.toggle('hidden', !isUnfollow);
    els.deleteSettingsCard.classList.toggle('hidden', !isDelete);
    els.igExceptionsCard.classList.toggle('hidden', !isIg);
    els.igSettingsCard.classList.toggle('hidden', !isIg);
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

  function renderModeLabelsAndStats(mode, stats) {
    if (mode === 'delete') {
      els.statPrimaryLabel.textContent = 'Deleted';
      els.statSecondaryLabel.textContent = 'Reposts';
      els.statPrimary.textContent = String(stats.deleted || 0);
      els.statSecondary.textContent = String(stats.undoneReposts || 0);
      els.statFailed.textContent = String(stats.failed || 0);
      els.startBtn.textContent = 'Start Deleting Posts';
      els.confirmText.textContent = 'Permanently delete posts on this profile?';
    } else if (mode === 'instagram') {
      els.statPrimaryLabel.textContent = 'Unfollowed';
      els.statSecondaryLabel.textContent = 'Protected';
      els.statPrimary.textContent = String(stats.unfollowed || 0);
      els.statSecondary.textContent = String(stats.skippedExceptions || 0);
      els.statFailed.textContent = String(stats.failed || 0);
      els.startBtn.textContent = 'Start Unfollowing';
      els.confirmText.textContent = 'Unfollow accounts in this Following list?';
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
    renderModeLabelsAndStats(selectedMode, {});
    applyBadge('offline', 'Offline');

    els.contextBanner.classList.remove('hidden');
    if (selectedMode === 'instagram') {
      els.contextMessage.textContent = 'Open instagram.com, go to your profile, and open your Following list.';
      els.openTargetBtn.textContent = 'Open Instagram';
      els.statusMessageBox.textContent = 'Not connected to an Instagram tab.';
    } else if (selectedMode === 'delete') {
      els.contextMessage.textContent = 'Open x.com/USERNAME on your profile page to delete posts.';
      els.openTargetBtn.textContent = 'Open X';
      els.statusMessageBox.textContent = 'Not connected to an X / Twitter tab.';
    } else {
      els.contextMessage.textContent = 'Open x.com or twitter.com on your Following page to unfollow.';
      els.openTargetBtn.textContent = 'Open My Following Page';
      els.statusMessageBox.textContent = 'Not connected to an X / Twitter tab.';
    }

    els.startBtn.disabled = true;
    els.activeControls.classList.add('hidden');
    els.confirmBar.classList.add('hidden');
    els.idleControls.classList.remove('hidden');
    setSettingsDisabled(selectedMode, false);
    renderLogs([]);
  }

  function renderActiveMode() {
    updateTabChrome();

    if (selectedMode === 'instagram') {
      if (currentTabPlatform !== 'instagram' || !lastIgPayload) {
        renderOfflineForSelectedMode();
        return;
      }

      const state = lastIgPayload;
      const status = state.status || 'idle';
      const stats = state.stats || {};
      const isActive = ACTIVE_STATUSES.has(status);
      const onFollowingList = Boolean(state.onFollowingList);

      renderModeLabelsAndStats('instagram', stats);
      applyBadge(status);
      els.statusMessageBox.textContent = state.message || '';
      setSettingsDisabled('instagram', isActive);

      if (!onFollowingList && !isActive) {
        els.contextBanner.classList.remove('hidden');
        els.contextMessage.textContent = 'Open your profile and click "Following" to open your Following list.';
        els.openTargetBtn.textContent = 'Open Following List';
        els.startBtn.disabled = true;
      } else {
        els.contextBanner.classList.add('hidden');
        els.startBtn.disabled = false;
      }

      if (isActive) {
        els.idleControls.classList.add('hidden');
        els.confirmBar.classList.add('hidden');
        els.activeControls.classList.remove('hidden');
        els.pauseResumeBtn.textContent = status === 'running' ? 'Pause' : 'Resume';
      } else {
        els.activeControls.classList.add('hidden');
        els.idleControls.classList.remove('hidden');
      }

      renderLogs(state.logs);
      return;
    }

    // X modes ('unfollow' or 'delete')
    if (currentTabPlatform !== 'x' || !lastXPayload) {
      renderOfflineForSelectedMode();
      return;
    }

    const payload = lastXPayload;
    const unfollowState = payload.unfollow || { status: 'idle', stats: {}, logs: [] };
    const deleteState = payload.delete || { status: 'idle', stats: {}, logs: [] };
    const modeState = selectedMode === 'delete' ? deleteState : unfollowState;
    const otherState = selectedMode === 'delete' ? unfollowState : deleteState;
    const otherActive = ACTIVE_STATUSES.has(otherState.status);

    const status = modeState.status || 'idle';
    const stats = modeState.stats || {};
    const isActive = ACTIVE_STATUSES.has(status);

    renderModeLabelsAndStats(selectedMode, stats);
    applyBadge(status);
    els.statusMessageBox.textContent = modeState.message || '';
    setSettingsDisabled(selectedMode, isActive);

    const onValidPage = selectedMode === 'delete'
      ? Boolean(payload.onProfilePostsPage)
      : Boolean(payload.onFollowingPage);

    if (!onValidPage && !isActive) {
      els.contextBanner.classList.remove('hidden');
      if (selectedMode === 'delete') {
        els.contextMessage.textContent = 'Navigate to your X / Twitter profile page (x.com/USERNAME).';
        els.openTargetBtn.textContent = 'Open My Profile';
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
      els.idleControls.classList.add('hidden');
      els.confirmBar.classList.add('hidden');
      els.activeControls.classList.remove('hidden');
      els.pauseResumeBtn.textContent = status === 'running' ? 'Pause' : 'Resume';
    } else {
      els.activeControls.classList.add('hidden');
      els.idleControls.classList.remove('hidden');
    }

    renderLogs(modeState.logs);
  }

  function handlePlatformPayload(payload) {
    if (!payload) return;

    if (payload.platform === 'instagram') {
      currentTabPlatform = 'instagram';
      lastIgPayload = payload;
      if (!userPickedTab) {
        selectedMode = 'instagram';
      }
      renderActiveMode();
      return;
    }

    currentTabPlatform = 'x';
    lastXPayload = payload;
    const unfollowState = payload.unfollow || {};
    const deleteState = payload.delete || {};

    if (!userPickedTab) {
      if (ACTIVE_STATUSES.has(deleteState.status)) {
        selectedMode = 'delete';
      } else if (ACTIVE_STATUSES.has(unfollowState.status)) {
        selectedMode = 'unfollow';
      } else if (payload.onProfilePostsPage && !payload.onFollowingPage) {
        selectedMode = 'delete';
      } else {
        selectedMode = 'unfollow';
      }
    }
    renderActiveMode();
  }

  async function startExecution() {
    els.confirmBar.classList.add('hidden');

    if (selectedMode === 'instagram') {
      const config = await saveIgSettings();
      const response = await sendToActiveTab('instagram', { type: 'START', config });
      if (response && response.state) {
        handlePlatformPayload(response.state);
      } else if (response && response.error) {
        els.statusMessageBox.textContent = response.error;
      }
      return;
    }

    const allXSettings = await saveXSettings();
    const config = selectedMode === 'delete' ? allXSettings.delete : allXSettings.unfollow;
    const response = await sendToActiveTab('x', { type: 'START', mode: selectedMode, config });
    if (response && response.state) {
      handlePlatformPayload(response.state);
    } else if (response && response.error) {
      els.statusMessageBox.textContent = response.error;
    }
  }

  function wireEvents() {
    const switchTab = (mode) => {
      userPickedTab = true;
      selectedMode = mode;
      els.confirmBar.classList.add('hidden');
      renderActiveMode();
    };

    els.tabUnfollow.addEventListener('click', () => switchTab('unfollow'));
    els.tabDelete.addEventListener('click', () => switchTab('delete'));
    els.tabInstagram.addEventListener('click', () => switchTab('instagram'));

    const xSettingInputs = [
      els.delayInput,
      els.maxUnfollowsInput,
      els.skipFollowersInput,
      els.dryRunInput,
      els.whitelistInput,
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

    const igSettingInputs = [els.igDelayInput, els.igMaxUnfollowsInput, els.igDryRunInput];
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

      if (selectedMode === 'instagram') {
        if (!tab || typeof tab.id !== 'number' || !isInstagramHostUrl(tab.url)) {
          await chrome.tabs.create({ url: 'https://www.instagram.com/' });
          window.close();
          return;
        }
        const response = await sendToActiveTab('instagram', { type: 'OPEN_FOLLOWING' });
        if (response && response.ok && response.state) {
          handlePlatformPayload(response.state);
        } else if (response && response.message) {
          els.statusMessageBox.textContent = response.message;
        }
        return;
      }

      let targetUrl = 'https://x.com/following';
      if (selectedMode === 'delete') {
        const handle = tab && tab.url ? extractHandleFromXUrl(tab.url) : '';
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
      if (selectedMode === 'instagram') isDryRun = els.igDryRunInput.checked;
      else if (selectedMode === 'delete') isDryRun = els.delDryRunInput.checked;
      else isDryRun = els.dryRunInput.checked;

      if (isDryRun) {
        void startExecution();
      } else {
        els.idleControls.classList.add('hidden');
        els.confirmBar.classList.remove('hidden');
      }
    });

    els.confirmStartBtn.addEventListener('click', () => {
      void startExecution();
    });

    els.cancelStartBtn.addEventListener('click', () => {
      els.confirmBar.classList.add('hidden');
      els.idleControls.classList.remove('hidden');
    });

    els.pauseResumeBtn.addEventListener('click', async () => {
      const action = els.pauseResumeBtn.textContent === 'Pause' ? 'PAUSE' : 'RESUME';
      if (selectedMode === 'instagram') {
        const response = await sendToActiveTab('instagram', { type: action });
        if (response && response.state) handlePlatformPayload(response.state);
      } else {
        const response = await sendToActiveTab('x', { type: action, mode: selectedMode });
        if (response && response.state) handlePlatformPayload(response.state);
      }
    });

    els.stopBtn.addEventListener('click', async () => {
      if (selectedMode === 'instagram') {
        const response = await sendToActiveTab('instagram', { type: 'STOP' });
        if (response && response.state) handlePlatformPayload(response.state);
      } else {
        const response = await sendToActiveTab('x', { type: 'STOP', mode: selectedMode });
        if (response && response.state) handlePlatformPayload(response.state);
      }
    });

    els.clearLogBtn.addEventListener('click', async () => {
      if (selectedMode === 'instagram') {
        const response = await sendToActiveTab('instagram', { type: 'RESET' });
        if (response && response.state) handlePlatformPayload(response.state);
        else renderLogs([]);
      } else {
        const response = await sendToActiveTab('x', { type: 'RESET', mode: selectedMode });
        if (response && response.state) handlePlatformPayload(response.state);
        else renderLogs([]);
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
        selectedMode = 'instagram';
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
