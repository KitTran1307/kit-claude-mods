# Safety Net privacy policy

Last updated: 2026-12-14.

Safety Net is one Claude Code hook that runs on your computer. Before each tool call it reads the call (the command text or the
file path) in memory and decides to allow or deny it. It does not store the text, write any file, run the command, use the network or
read your login tokens. It reads two small config files: the one shipped in the plugin and, if you made one, `kit-safety.json`
in your Claude config folder. Nothing is sent anywhere.
