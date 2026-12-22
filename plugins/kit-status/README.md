# Status Dot (kit-status)

See at a glance which sessions need you. Status Dot puts a colored dot at the start of each session's name in the
Claude desktop app's sidebar and moves it as the session works.

| Dot | When |
| --- | --- |
| 🔵 | Claude is working on a turn. |
| ⏳ | Claude stopped, but a background command, a monitor or a background agent is still running and will wake it. |
| 🟠 | Claude is waiting for you: a permission prompt or a question is open, its last reply ends on a question, or the turn stopped on an error. |
| ✅ | Claude finished and nothing is waiting. |

## Install

```
/plugin install kit-status --marketplace KitTran1307/kit-claude-mods
```

That is all: sessions you start or resume afterwards get the dot, with nothing to set up. In the desktop app: click +
next to the prompt box, then Plugins, Add marketplace with `KitTran1307/kit-claude-mods`, then Add plugin.

## Good to know

- Only the desktop app has a sidebar. In the terminal, an editor or a cloud session the plugin does nothing.
- It renames the session itself, through the app's own session tools, so the dot also shows in the session list on the
  phone. Remove the dot by hand at any time; it comes back at the next turn.
- If the app would ask you to approve a rename (a title you typed yourself, outside bypass mode), the plugin stops
  renaming that session instead of asking every turn.
- A reply counts as a question when its last line ends with a question mark (`?`, `？` or `؟`). Links and code blocks do not count;
  a rhetorical question at the end does.
- The dot for an open permission prompt needs Claude Code 2.1.333 or later; the rest works on earlier versions.
- A background command that never ends, such as a dev server, stops counting after two hours. If you interrupt Claude, a command
  it had just started counts from its next reply, and work you stop by hand keeps the ⏳ until then.
- No network, no model calls, nothing stored.
