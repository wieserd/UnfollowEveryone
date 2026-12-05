(() => {
  'use strict';

  const STORAGE_KEY = 'xUnfollowSettings';

  const DEFAULT_SETTINGS = {
    delaySeconds: 1.5,
    maxUnfollows: 0,
    skipFollowers: false,
    dryRun: false,
    whitelist: '',
  };

  const els = {
    statusBadge: document.getElementById('statusBadge'),
    contextBanner: document.getElementById('contextBanner'),
    contextMessage: document.getElementById('contextMessage'),
    openFollowingBtn: document.getElementById('openFollowingBtn'),
    statusMessageBox: document.getElementById('statusMessageBox'),
    statUnfollowed: document.getElementById('statUnfollowed'),
    statSkipped: document.getElementById('statSkipped'),
    statFailed: document.getElementById('statFailed'),
    idleControls: document.getElementById('idleControls'),
    startBtn: document.getElementById('startBtn'),
    confirmBar: document.getElementById('confirmBar'),
    confirmStartBtn: document.getElementById('confirmStartBtn'),
    cancelStartBtn: document.getElementById('cancelStartBtn'),
    activeControls: document.getElementById('activeControls'),
    pauseResumeBtn: document.getElementById('pauseResumeBtn'),
    stopBtn: document.getElementById('stopBtn'),
    delayInput: document.getElementById('delayInput'),
    maxUnfollowsInput: document.getElementById('maxUnfollowsInput'),
    skipFollowersInput: document.getElementById('skipFollowersInput'),
    dryRunInput: document.getElementById('dryRunInput'),
    whitelistInput: document.getElementById('whitelistInput'),
    clearLogBtn: document.getElementById('clearLogBtn'),
    logList: document.getElementById('logList'),
  };

  let activeTabId = null;
  let currentOnFollowingPage = false;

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

  function readSettingsFromForm() {
    const delayVal = parseFloat(els.delayInput.value);
    const maxVal = parseInt(els.maxUnfollowsInput.value, 10);
    return {
      delaySeconds: Number.isFinite(delayVal) ? Math.min(15, Math.max(0.5, delayVal)) : DEFAULT_SETTINGS.delaySeconds,
      maxUnfollows: Number.isFinite(maxVal) && maxVal > 0 ? maxVal : 0,
      skipFollowers: Boolean(els.skipFollowersInput.checked),
      dryRun: Boolean(els.dryRunInput.checked),
      whitelist: els.whitelistInput.value || '',
    };
  }

  function applySettingsToForm(settings) {
    const merged = { ...DEFAULT_SETTINGS, ...(settings || {}) };
    els.delayInput.value = String(merged.delaySeconds);
    els.maxUnfollowsInput.value = String(merged.maxUnfollows);
    els.skipFollowersInput.checked = Boolean(merged.skipFollowers);
    els.dryRunInput.checked = Boolean(merged.dryRun);
    els.whitelistInput.value = merged.whitelist || '';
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
      applySettingsToForm(DEFAULT_SETTINGS);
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
      // Tab may have been open before extension install/reload; inject scripts and retry once.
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

  function setSettingsDisabled(disabled) {
    els.delayInput.disabled = disabled;
    els.maxUnfollowsInput.disabled = disabled;
    els.skipFollowersInput.disabled = disabled;
    els.dryRunInput.disabled = disabled;
    els.whitelistInput.disabled = disabled;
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

  function renderState(state) {
    if (!state) return;

    const status = state.status || 'idle';
    const stats = state.stats || {};
    const skippedTotal = (stats.skippedWhitelist || 0) + (stats.skippedFollowers || 0);

    currentOnFollowingPage = Boolean(state.onFollowingPage);

    els.statUnfollowed.textContent = String(stats.unfollowed || 0);
    els.statSkipped.textContent = String(skippedTotal);
    els.statFailed.textContent = String(stats.failed || 0);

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
    els.statusMessageBox.textContent = state.message || '';

    const isActive = status === 'running' || status === 'paused' || status === 'rate_limited';
    setSettingsDisabled(isActive);

    if (!currentOnFollowingPage && !isActive) {
      els.contextBanner.classList.remove('hidden');
      els.contextMessage.textContent = 'Navigate to your X / Twitter Following page (x.com/<handle>/following).';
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
  }

  function renderNotOnX() {
    currentOnFollowingPage = false;
    els.statusBadge.textContent = 'Offline';
    els.statusBadge.className = 'badge idle';
    els.contextBanner.classList.remove('hidden');
    els.contextMessage.textContent = 'Open x.com or twitter.com on your Following page to use this extension.';
    els.statusMessageBox.textContent = 'Not connected to an X / Twitter tab.';
    els.startBtn.disabled = true;
    els.activeControls.classList.add('hidden');
    els.confirmBar.classList.add('hidden');
    els.idleControls.classList.remove('hidden');
    setSettingsDisabled(false);
  }

  async function startExecution() {
    const config = await saveSettings();
    els.confirmBar.classList.add('hidden');
    const response = await sendToActiveTab({ type: 'START', config });
    if (response && response.state) {
      renderState(response.state);
    } else if (response && response.error) {
      els.statusMessageBox.textContent = response.error;
    }
  }

  function wireEvents() {
    const settingInputs = [
      els.delayInput,
      els.maxUnfollowsInput,
      els.skipFollowersInput,
      els.dryRunInput,
      els.whitelistInput,
    ];
    for (const input of settingInputs) {
      input.addEventListener('change', () => {
        void saveSettings();
      });
    }

    els.openFollowingBtn.addEventListener('click', async () => {
      const tab = await getActiveTab();
      const targetUrl = 'https://x.com/following';
      if (tab && typeof tab.id === 'number' && isXHostUrl(tab.url)) {
        await chrome.tabs.update(tab.id, { url: targetUrl });
      } else {
        await chrome.tabs.create({ url: targetUrl });
      }
      window.close();
    });

    els.startBtn.addEventListener('click', () => {
      if (!currentOnFollowingPage) return;
      if (els.dryRunInput.checked) {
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
      const response = await sendToActiveTab({ type: action });
      if (response && response.state) {
        renderState(response.state);
      }
    });

    els.stopBtn.addEventListener('click', async () => {
      const response = await sendToActiveTab({ type: 'STOP' });
      if (response && response.state) {
        renderState(response.state);
      }
    });

    els.clearLogBtn.addEventListener('click', async () => {
      const response = await sendToActiveTab({ type: 'RESET' });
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
