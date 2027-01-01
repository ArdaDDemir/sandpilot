# Notifications and phone use

Sandpilot can notify you when an agent finishes, needs an answer or stops, also while the
dashboard is closed.

## Turn them on

Open the **Agent** tab of a workspace and select **Turn on** under Notifications. The
setting belongs to the browser you use and covers all your workspaces. **Send a test**
checks the whole path. Logging out turns notifications off for that browser.

Browsers allow notifications only on HTTPS and on `localhost`. To use them from another
device, serve the dashboard with TLS, for example as described in
[Install on Ubuntu](install-ubuntu.md). The API host needs outgoing HTTPS to the push
service of the browser.

## Install on a phone

Open the dashboard over HTTPS, then:

- **Android, Chrome:** open the menu and select **Add to Home screen** or **Install app**.
- **iPhone and iPad, Safari:** select **Share**, then **Add to Home Screen**. Notifications
  work only in the installed app there, so turn them on after opening it from the home
  screen.

Questions of an agent have a button for each answer. In the **Terminal** view of a session you
also find keys that phone keyboards do not have, such as Esc, Tab and the arrows.

The app has no offline mode, because everything in it lives on the server.

## When a notification is sent

| Notification | Reason |
| --- | --- |
| *Agent* has a question for you | The screen of the agent shows a question |
| *Agent* is waiting for you | The agent printed output for at least 3 seconds and then nothing for 5 seconds |
| *Agent* session ended | The agent exited by itself. Stopping a session or a workspace in the dashboard is not reported |

A notification opens the session it is about.

Agents have no common signal for "finished", so Sandpilot watches whether the terminal is
still changing. When it stops, Sandpilot looks for a question on the screen. An agent that prints nothing for 5 seconds while
it works causes an early notification, and answers that take less than 3 seconds cause
none. Nothing is sent for the session that is open in front of you.

Notifications that happen while the API is down or not connected to the runner are lost.

## Privacy

A notification contains the name of the agent, the workspace and the branch. It never
contains tasks, code or output. It travels through the push service of your browser,
which is run by Google, Mozilla, Apple or Microsoft. The text is encrypted for your browser, so that service
sees only when a notification is sent, its size, and the address of your server.

Sandpilot stores the push address and the public keys of each browser in the
`PushSubscription` table. It removes them when you turn notifications off, log out, or
when the push service reports that the browser is gone. Requests go only to the known push
services.

The server key for push services is derived from `AUTH_SECRET`. After you change it, open
the Agent tab once in every browser to subscribe again.
