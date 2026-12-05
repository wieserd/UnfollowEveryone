# UnfollowEveryone

A Manifest V3 Chrome extension for safely unfollowing accounts sequentially from your X (Twitter) **Following** page.

## Features

- **Sequential Unfollowing**: Processes one account at a time with confirmation modal handling and direct-toggle detection instead of firing concurrent clicks.
- **Classic & Tailwind UI Support**: Detects unfollow buttons across `[data-testid$="-unfollow"]`, `aria-label` attributes, and X's Tailwind UI (`Following` buttons and `#layers` portal dialogs), while ignoring navigation tabs and sidebars.
- **Automatic Downward Scrolling**: Queries the live virtualized DOM after each row, scrolls downward automatically, waits patiently for `[role="progressbar"]` loading spinners, and uses bottom scroll-nudge refreshes to load remaining accounts.
- **Persistent In-Page Execution**: Runs inside the page content script so closing the popup never stops execution, with a Shadow DOM floating mini-HUD pill, live toolbar badge/tooltip, and popup polling.
- **Safety Controls**:
  - **Dry Run** mode to simulate and preview without unfollowing anyone.
  - **Whitelist** handles to keep.
  - **Skip Followers** option to keep accounts that follow you back (`[data-testid="userFollowIndicator"]`).
  - **Max Unfollows** cap per session.
  - **Rate-Limit Auto-Pause** when X shows a rate-limit toast notification.
  - **Navigation Guard** that stops automatically if you leave a `/following` page.

## Installation

### 1. Clone the repository

```bash
git clone https://github.com/wieserd/UnfollowEveryone.git
```

### 2. Load into Google Chrome

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `UnfollowEveryone` folder.

## Usage & Settings

1. Sign in to `x.com` (or `twitter.com`) and navigate to your **Following** page (`https://x.com/<your_handle>/following`), or click **Open My Following Page** in the extension popup.
2. Configure your preferences (saved automatically via `chrome.storage.local`):

| Setting | Default | Description |
| --- | --- | --- |
| **Delay (seconds)** | `1.5` | Wait duration between unfollows (`0.5`–`15s`, plus slight random jitter). |
| **Max unfollows** | `0` | Maximum accounts to unfollow per run (`0` = all visible accounts). |
| **Skip followers** | Off | Keeps accounts showing the "Follows you" indicator. |
| **Dry Run** | Off | Simulates actions and logs what would be unfollowed without clicking. |
| **Whitelist** | Empty | Handles to keep, separated by commas, spaces, semicolons, or newlines (e.g., `@friend1, @friend2`). |

3. Click **Start Unfollowing** (and confirm when not in Dry Run mode).
4. Use **Pause / Resume** or **Stop** from either the popup or the floating bottom-right HUD pill.

## Project Structure

```text
.
├── manifest.json       # Chrome Extension Manifest V3 configuration
├── engine.js           # Core sequential unfollow, DOM detection, and scroll engine
├── content.js          # In-page controller host and Shadow DOM floating HUD
├── background.js       # Service worker for toolbar badge and tooltip updates
├── popup.html          # Extension popup markup
├── popup.css           # Dark-mode popup styling
├── popup.js            # Popup UI state sync, settings persistence, and controls
├── icons/              # Extension icons (16x16, 48x48, 128x128)
└── tests/
    └── engine.test.js  # Node.js unit tests for engine.js
```

## Testing

Requires Node.js 18+:

```bash
node --test tests/engine.test.js
```

## Disclaimer

This tool automates interactions in your own browser session. Use reasonable delays and limits to avoid triggering X's rate limits or anti-automation checks.

## License

Licensed under the GNU General Public License v3.0. See [LICENSE](LICENSE) for full text.
