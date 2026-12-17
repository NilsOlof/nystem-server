# Nystem server

- This site is run by the Nystem server Mac app (`module/native-macos`), which starts and owns the `node server.js --client=self` process. Never start, stop, or restart it from a terminal, and never suggest doing so; a second instance breaks the site.
- `$nystem-server-control` cannot restart this project because it is the server manager. When a change needs a restart, ask the user to choose **File → Restart Server** in the app. This also restarts the servers it manages.
- Changes to the app itself need `module/native-macos/build.sh` and then quitting and reopening the app.

## Login

- A dedicated local super account already exists. Never create another one or ask the user to sign in.
- To sign in the built-in browser, open `http://nystem.localhost/admin`, then run `node ~/.codex/skills/nystem-websocket/scripts/nystem-websocket.mjs --dev-login` from the project root. Enter the returned `login` as email and `code` as password in the login form. The code works once and expires after 60 seconds; run the command again for a new one.
- Use this instead of the `local-session.mjs` script in Claude's `$login-as-super` skill, which wrongly reports that an account must be provisioned for this site.
- The server side of the code login is `core/session/dev.js`. Never write the code in replies or files.
- Project files are at `/server/git/<server id>/files`, reached from the Git button on a server in the overview.
