# UnfollowEveryone

A Manifest V3 Chrome extension for safely **unfollowing everyone** on your X (Twitter) Following page or **deleting all posts & reposts** from your X profile (`x.com/USERNAME`) sequentially.

## Features

- **Two Cleanup Modes in One Extension**:
  - **Unfollow**: Sequentially unfollows accounts on `x.com/<handle>/following` with whitelist support and an option to keep followers.
  - **Delete Posts**: Sequentially deletes your posts (and optionally undoes reposts) on `x.com/USERNAME`, supporting both classic `[data-testid]` selectors and X's Base-UI / Tailwind DOM (`x-button-slot` menu triggers, `[id^="base-ui-"]`, and `.relative.min-w-0.flex-1` menu items).
- **Automatic Downward Scrolling**: Queries the live virtualized DOM after each item, scrolls downward automatically, waits patiently for `[role="progressbar"]` loading spinners, and nudges infinite scroll when reaching the bottom.
- **Persistent In-Page Execution**: Runs inside the page content script so closing the popup never stops execution, with a Shadow DOM floating mini-HUD pill, live toolbar badge/tooltip, and popup polling.
- **Safety Controls**:
  - **Dry Run** mode to preview actions without unfollowing or deleting anything.
  - **Whitelist / Keyword Exclusion**: Keep specific handles (Unfollow mode) or posts containing specified keywords (Delete Posts mode).
  - **Max Cap** per run (`0` = all).
  - **Rate-Limit Auto-Pause** when X shows a rate-limit toast notification.
  - **Navigation Guard** that stops automatically if you leave `/following` or your profile page.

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

### Unfollow Mode
1. Open your **Following** page (`https://x.com/<your_handle>/following`).
2. Configure **Delay**, **Max unfollows**, **Skip accounts that follow you back**, **Dry Run**, or **Whitelist**.
3. Click **Start Unfollowing** and confirm.

### Delete Posts Mode
1. Open your **Profile** page (`https://x.com/<your_handle>` or `/with_replies`, `/media`, `/highlights`).
2. Switch to the **Delete Posts** tab in the popup (auto-selected when you are on your profile).
3. Configure **Delay**, **Max posts**, **Also undo reposts (retweets)** (enabled by default), **Dry Run**, or **Keep posts containing keywords**.
4. Click **Start Deleting Posts** and confirm.

## Project Structure

```text
.
├── manifest.json       # Chrome Extension Manifest V3 configuration
├── engine.js           # Core sequential unfollow, delete posts, DOM detection, and scroll engine
├── content.js          # In-page dual-mode controller host and Shadow DOM floating HUD
├── background.js       # Service worker for toolbar badge and tooltip updates
├── popup.html          # Dual-tab extension popup markup
├── popup.css           # Dark-mode popup styling
├── popup.js            # Popup tab switching, state sync, settings persistence, and controls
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

This tool automates interactions in your own browser session. Deleting posts and unfollowing accounts cannot be undone—test with **Dry Run** first and use reasonable delays to avoid triggering X's rate limits.

## License

Licensed under the GNU General Public License v3.0. See [LICENSE](LICENSE) for full text.
