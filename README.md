# UnfollowEveryone

> [!WARNING]
> **Disclaimer — Use at Your Own Risk**
>
> - **No Affiliation:** This project is independent and is **not affiliated with, endorsed by, or associated with X Corp. (Twitter), Instagram, Meta Platforms, Inc.,** or any related entities.
> - **Provided "AS IS":** This software is provided **"AS IS"**, without warranty or guarantee of any kind, express or implied.
> - **Account Risk:** Automating browser actions (unfollowing, following back, or deleting posts) may violate platform Terms of Service and **can result in rate limits, temporary restrictions, or permanent account bans/suspensions**.
> - **Your Responsibility:** You use this extension **entirely at your own risk**. Test with **Dry Run** first and use conservative delays. The authors and contributors accept no liability for any damages or account actions.

A Manifest V3 Chrome extension for safely **unfollowing everyone**, **following back followers**, or **deleting all posts & reposts** across **X (Twitter)** and **Instagram** sequentially.

## Features

- **Organized Platform & Action Tabs**:
  - **X / Twitter** → **Unfollow** | **Follow Back** | **Delete**
  - **Instagram** → **Unfollow** | **Follow Back**
- **Follower Protection (Default ON on X)**:
  - **Skip accounts that follow you back** is enabled by default when unfollowing on X and detects both `[data-testid="userFollowIndicator"]` and X's Tailwind `"Follows you"` / localized badges.
- **Follow Back Automation**:
  - Sequentially follows back accounts from your X **Followers** (`x.com/<handle>/followers`) or Instagram **Followers** modal/page, with exclusion/exception lists, `Dry Run`, and max caps.
- **Delete Posts Mode (X)**:
  - Sequentially deletes your posts (and optionally undoes reposts) on `x.com/USERNAME`, supporting both classic `[data-testid]` selectors and X's Base-UI / Tailwind DOM (`x-button-slot` menu triggers, `[id^="base-ui-"]`, and `.relative.min-w-0.flex-1` menu items).
- **Persistent In-Page Execution**: Runs inside the page content script so closing the popup never stops execution, with a Shadow DOM floating mini-HUD pill, live toolbar badge/tooltip, and popup polling.
- **Safety Controls**:
  - **Dry Run** mode to simulate actions before making real changes.
  - **Whitelist / Exceptions / Keyword Exclusion** per mode.
  - **Max Cap** per run (`0` = all).
  - **Rate-Limit Auto-Pause** when X or Instagram displays a rate-limit / action-block warning.
  - **Context Guard** that stops automatically if you navigate away or close the list modal.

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

### X / Twitter
- **Unfollow**: Open `https://x.com/<your_handle>/following`. **Skip accounts that follow you back** is enabled by default; add extra handles to **Whitelist** if needed.
- **Follow Back**: Open `https://x.com/<your_handle>/followers` to follow back followers sequentially (with optional **Exclude handles**).
- **Delete**: Open `https://x.com/<your_handle>` (or `/with_replies`, `/media`, `/highlights`) to delete posts and optionally undo reposts.

### Instagram
- **Unfollow**: Open your profile → **Following** list modal. Add protected handles under **Exceptions (Do Not Unfollow)**.
- **Follow Back**: Open your profile → **Followers** list modal. Any handles in **Exceptions (Skip Accounts)** are skipped.

## Project Structure

```text
.
├── manifest.json             # Chrome Extension Manifest V3 configuration (X + Instagram)
├── engine.js                 # Core X Unfollow, Follow Back & Delete Posts engine
├── content.js                # X content script host and Shadow DOM floating HUD
├── instagram-engine.js       # Core Instagram Unfollow & Follow Back engine
├── instagram-content.js      # Instagram content script host and Shadow DOM floating HUD
├── background.js             # Service worker for toolbar badge and tooltip updates
├── popup.html                # Two-level platform & mode popup markup
├── popup.css                 # Dark-mode popup styling (X + Instagram theme accents)
├── popup.js                  # Popup tab switching, state sync, settings persistence, and controls
├── icons/                    # Extension icons (16x16, 48x48, 128x128)
└── tests/
    ├── engine.test.js            # Node.js unit tests for engine.js
    └── instagram-engine.test.js  # Node.js unit tests for instagram-engine.js
```

## Testing

Requires Node.js 18+:

```bash
node --test tests/engine.test.js tests/instagram-engine.test.js
```

## Disclaimer

This tool automates interactions in your own browser session. Deleting posts and unfollowing/following accounts cannot be undone—test with **Dry Run** first and use reasonable delays to avoid triggering X or Instagram rate limits.

## License

Licensed under the GNU General Public License v3.0. See [LICENSE](LICENSE) for full text.
