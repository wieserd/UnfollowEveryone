(() => {
  'use strict';

  const STORAGE_KEY = 'xUnfollowSettings';
  const ACTIVE_STATUSES = new Set(['running', 'paused', 'rate_limited']);

  const DEFAULT_UNFOLLOW_SETTINGS = {
    delaySeconds: 1.5,
    maxUnfollows: 0,
    skipFollowers: false,
    dryRun: false,
    whitelist: '',
  };

  const DEFAULT_DELETE_SETTINGS = {
    delaySeconds: 1.5,
    maxDeletes: 0,
    undoReposts: true,
    dryRun: false,
    excludeKeywords: '',
  };

  const els = {
    statusBadge: document.getElementById('statusBadge'),
    tabUnfollow: document.getElementById('tabUnfollow'),
    tabDelete: document.getElementById('tabDelete'),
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
    clearLogBtn: document.getElementById('clearLogBtn'),
    logList: document.getElementById('logList'),
  };

  let activeTabId = null;
  let selectedMode = 'unfollow';
  let userPickedTab = false;
  let lastPayload = null;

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

  function extractHandleFromUrl(urlString) {
    if (typeof urlString !== 'string') return '';
    try {
      const parsed = new URL(urlString);
      const seg = parsed.pathname.replace(/\/+$/, '').split('/').filter(Boolean)[0] || '';
      if (/^[A-Za-z0-9_]{1,15}$/.test(seg) && !['i', 'home', 'explore', 'notifications', 'messages', 'settings', 'search'].includes(seg.toLowerCase())) {
        return seg;
      }
      return '';
    } catch {
      return '';
    }
  }

  function clampDelay(raw, fallback) {
    const val = parseFloat(raw);
    return Number.isFinite(val) ? Math.min(15, Math.max(0.5, val)) : fallback;
  }

  function readSettingsFromForm() {
    const maxUnfollows = parseInt(els.maxUnfollowsInput.value, 10);
    const maxDeletes = parseInt(els.delMaxDeletesInput.value, 10);
    return {
      unfollow: {
        delaySeconds: clampDelay(els.delayInput.value, DEFAULT_UNFOLLOW_SETTINGS.delaySeconds),
        maxUnfollows: Number.isFinite(maxUnfollows) && maxUnfollows > 0 ? maxUnfollows : 0,
        skipFollowers: Boolean(els.skipFollowersInput.checked),
        dryRun: Boolean(els.dryRunInput.checked),
        whitelist: els.whitelistInput.value || '',
      },
      delete: {
        delaySeconds: clampDelay(els.delDelayInput.value, DEFAULT_DELETE_SETTINGS.delaySeconds),
        maxDeletes: Number.isFinite(maxDeletes) && maxDeletes > 0 ? maxDeletes : 0,
        undoReposts: Boolean(els.delUndoRepostsInput.checked),
        dryRun: Boolean(els.delDryRunInput.checked),
        excludeKeywords: els.delKeywordsInput.value || '',
      },
    };
  }

  function applySettingsToForm(raw) {
    // Support migrating legacy flat settings into unfollow
    const isNested = raw && (raw.unfollow || raw.delete);
    const unfollow = {
      ...DEFAULT_UNFOLLOW_SETTINGS,
      ...(isNested ? raw.unfollow : raw || {}),
    };
    const del = {
      ...DEFAULT_DELETE_SETTINGS,
      ...(isNested && raw.delete ? raw.delete : {}),
    };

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

  async function saveSettings() {
    const settings = readSettingsFromForm();
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: settings });
    } catch {
      // Ignore storage errors.
    }
    return settings;
  }

  async function loadSettings() {
    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      applySettingsToForm(data[STORAGE_KEY]);
    } catch {
      applySettingsToForm(null);
    }
  }

  async function getActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs && tabs.length > 0 ? tabs[0] : null;
  }

  async function sendToActiveTab(message) {
    const tab = await getActiveTab();
    if (!tab || typeof tab.id !== 'number') {
      return { ok: false, notOnX: true };
    }
    activeTabId = tab.id;

    if (!isXHostUrl(tab.url)) {
      return { ok: false, notOnX: true, url: tab.url || '' };
    }

    try {
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['engine.js', 'content.js'],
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
    } else {
      els.delDelayInput.disabled = disabled;
      els.delMaxDeletesInput.disabled = disabled;
      els.delUndoRepostsInput.disabled = disabled;
      els.delDryRunInput.disabled = disabled;
      els.delKeywordsInput.disabled = disabled;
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

  function updateTabButtons() {
    const isDelete = selectedMode === 'delete';
    els.tabUnfollow.classList.toggle('active', !isDelete);
    els.tabUnfollow.setAttribute('aria-selected', String(!isDelete));
    els.tabDelete.classList.toggle('active', isDelete);
    els.tabDelete.setAttribute('aria-selected', String(isDelete));

    els.unfollowSettingsCard.classList.toggle('hidden', isDelete);
    els.deleteSettingsCard.classList.toggle('hidden', !isDelete);
  }

  function renderState(payload) {
    if (!payload) return;
    lastPayload = payload;

    const unfollowState = payload.unfollow || { status: 'idle', stats: {}, logs: [] };
    const deleteState = payload.delete || { status: 'idle', stats: {}, logs: [] };

    if (!userPickedTab) {
      if (ACTIVE_STATUSES.has(deleteState.status)) {
        selectedMode = 'delete';
      } else if (ACTIVE_STATUSES.has(unfollowState.status)) {
        selectedMode = 'unfollow';
      } else if (payload.onProfilePostsPage && !payload.onFollowingPage) {
        selectedMode = 'delete';
      } else if (payload.onFollowingPage) {
        selectedMode = 'unfollow';
      }
    }

    updateTabButtons();

    const modeState = selectedMode === 'delete' ? deleteState : unfollowState;
    const otherState = selectedMode === 'delete' ? unfollowState : deleteState;
    const otherActive = ACTIVE_STATUSES.has(otherState.status);

    const status = modeState.status || 'idle';
    const stats = modeState.stats || {};
    const isActive = ACTIVE_STATUSES.has(status);

    if (selectedMode === 'delete') {
      els.statPrimaryLabel.textContent = 'Deleted';
      els.statSecondaryLabel.textContent = 'Reposts';
      els.statPrimary.textContent = String(stats.deleted || 0);
      els.statSecondary.textContent = String(stats.undoneReposts || 0);
      els.statFailed.textContent = String(stats.failed || 0);
      els.startBtn.textContent = 'Start Deleting Posts';
      els.confirmText.textContent = 'Permanently delete posts on this profile?';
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

    const badgeLabels = {
      idle: 'Idle',
      running: 'Running',
      paused: 'Paused',
      rate_limited: 'Rate Limit',
      done: 'Done',
      stopped: 'Stopped',
    };
    els.statusBadge.textContent = badgeLabels[status] || status;
    els.statusBadge.className = `badge ${status}`;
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

  function renderNotOnX() {
    lastPayload = null;
    updateTabButtons();
    els.statusBadge.textContent = 'Offline';
    els.statusBadge.className = 'badge idle';
    els.contextBanner.classList.remove('hidden');
    if (selectedMode === 'delete') {
      els.contextMessage.textContent = 'Open x.com/USERNAME on your profile page to delete posts.';
      els.openTargetBtn.textContent = 'Open X';
    } else {
      els.contextMessage.textContent = 'Open x.com or twitter.com on your Following page to unfollow.';
      els.openTargetBtn.textContent = 'Open My Following Page';
    }
    els.statusMessageBox.textContent = 'Not connected to an X / Twitter tab.';
    els.startBtn.disabled = true;
    els.activeControls.classList.add('hidden');
    els.confirmBar.classList.add('hidden');
    els.idleControls.classList.remove('hidden');
    setSettingsDisabled('unfollow', false);
    setSettingsDisabled('delete', false);
  }

  async function startExecution() {
    const allSettings = await saveSettings();
    const config = selectedMode === 'delete' ? allSettings.delete : allSettings.unfollow;
    els.confirmBar.classList.add('hidden');
    const response = await sendToActiveTab({ type: 'START', mode: selectedMode, config });
    if (response && response.state) {
      renderState(response.state);
    }
    if (response && response.error) {
      els.statusMessageBox.textContent = response.error;
    }
  }

  function wireEvents() {
    els.tabUnfollow.addEventListener('click', () => {
      userPickedTab = true;
      selectedMode = 'unfollow';
      els.confirmBar.classList.add('hidden');
      if (lastPayload) renderState(lastPayload);
      else renderNotOnX();
    });

    els.tabDelete.addEventListener('click', () => {
      userPickedTab = true;
      selectedMode = 'delete';
      els.confirmBar.classList.add('hidden');
      if (lastPayload) renderState(lastPayload);
      else renderNotOnX();
    });

    const settingInputs = [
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
    for (const input of settingInputs) {
      input.addEventListener('change', () => {
        void saveSettings();
      });
    }

    els.openTargetBtn.addEventListener('click', async () => {
      const tab = await getActiveTab();
      let targetUrl = 'https://x.com/following';
      if (selectedMode === 'delete') {
        const handle = tab && tab.url ? extractHandleFromUrl(tab.url) : '';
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
      const isDryRun = selectedMode === 'delete' ? els.delDryRunInput.checked : els.dryRunInput.checked;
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
      const response = await sendToActiveTab({ type: action, mode: selectedMode });
      if (response && response.state) {
        renderState(response.state);
      }
    });

    els.stopBtn.addEventListener('click', async () => {
      const response = await sendToActiveTab({ type: 'STOP', mode: selectedMode });
      if (response && response.state) {
        renderState(response.state);
      }
    });

    els.clearLogBtn.addEventListener('click', async () => {
      const response = await sendToActiveTab({ type: 'RESET', mode: selectedMode });
      if (response && response.state) {
        renderState(response.state);
      } else {
        renderLogs([]);
      }
    });

    chrome.runtime.onMessage.addListener((message, sender) => {
      if (!message || message.type !== 'STATE_UPDATE') return;
      if (sender && sender.tab && activeTabId !== null && sender.tab.id !== activeTabId) {
        return;
      }
      renderState(message.state);
    });
  }

  async function init() {
    await loadSettings();
    const initialTab = await getActiveTab();
    if (initialTab && typeof initialTab.id === 'number') {
      activeTabId = initialTab.id;
    }
    wireEvents();

    const syncFromTab = async () => {
      const response = await sendToActiveTab({ type: 'GET_STATE' });
      if (response && response.ok && response.state) {
        renderState(response.state);
      } else if (response && response.notOnX) {
        renderNotOnX();
      } else {
        renderNotOnX();
        if (response && response.error) {
          els.statusMessageBox.textContent = response.error;
        }
      }
    };

    await syncFromTab();

    let polling = false;
    const pollId = setInterval(() => {
      if (polling) return;
      polling = true;
      void syncFromTab().finally(() => {
        polling = false;
      });
    }, 500);

    window.addEventListener('unload', () => {
      clearInterval(pollId);
    });
  }

  void init();
})();
