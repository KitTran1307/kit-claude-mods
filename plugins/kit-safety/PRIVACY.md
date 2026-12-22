# Safety Net privacy policy

Last updated: 2026-12-22.

Safety Net runs inside Claude Code on your computer. Before each tool call it reads the call (the command text or the
file path) in memory and decides to allow or deny it. It does not store the text, write any file, run the command, use the network or
read your login tokens. The only file it reads is `kit-safety.json`
in your Claude config folder, if you made one; to protect the folders you list there, it also looks whether a file exists. Nothing is sent anywhere.
