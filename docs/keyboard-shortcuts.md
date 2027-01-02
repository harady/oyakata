# Keyboard shortcuts

Oyakata's keyboard shortcuts, as the app lists them. The same list drives the key handling and the sheet you open with **Ctrl+/** (the **Keyboard shortcuts** command), so the two never disagree.

## How the keys work

- **Windows and Linux** use the keys as written.
- **macOS** uses **Command** where this page says Ctrl, and **Option** where it says Alt. Control itself is left to the terminal and the text box. The exceptions are Ctrl+Tab, Ctrl+Shift+Tab and Ctrl+\`, which stay on Control (Cmd+\` moves between an app's windows on a Mac), and picking a part of the page, which takes either key. The app shows these keys there with the signs the Mac's menus use: ⌘ Command, ⇧ Shift, ⌥ Option and ⌃ Control.
- macOS also has its standard app keys from the system menus (Cmd+, for the settings, Cmd+Q to quit, Cmd+H to hide, Cmd+M to minimize, and the editing keys Cmd+C, Cmd+V, Cmd+X, Cmd+Z, Cmd+A, and Control+Cmd+F for full screen).
- Keys are matched by the character typed and, when none is typed, by the key's place. They work on a Japanese keyboard as well as a US one, where `\`, `[` and `]` sit on different keys and Shift turns them into other characters.
- While an input method is composing text, no shortcut fires.
- A shortcut is the app's even while a terminal has the keyboard, except where noted.
- While a dialog or palette is open, keys act on it, not on the sessions behind it (zoom, full screen and developer tools still work).
- F6 and Shift+F6 go round the areas that are on screen. In a shell terminal that shows a full-screen program (vim, say), F6 goes to the program, so use another shortcut to leave it. An agent's terminal does not keep it.
- The keys that go to the pane beside put the keyboard where you write there: the message box, the terminal or the file. A pane collapsed to its header is passed over. On Windows and macOS the file editor keeps up and down to add a cursor; other keys chosen for these go to the pane from there too. On Linux with GNOME (Ubuntu's own desktop), Ctrl+Alt with an arrow switches workspaces and never reaches the app: give these shortcuts other keys in the shortcut sheet.
- Holding a key down repeats only next and previous tab (also of the same kind) and zoom. The others act once per press.
- You can give a shortcut other keys in the shortcut sheet (**Ctrl+/**): press **Change** beside it, then press the new keys; **Reset** puts the first keys back. Rows marked **Fixed** (the text box's own keys, the diff's keys) cannot be changed. A moved shortcut no longer answers to its first keys, and a key already in use is refused. A shortcut you choose must hold Ctrl or Alt (on macOS, Command or Option) or be a function key, so it never takes the keys typed into a box.

## Sessions and tabs

| Keys | What happens |
| --- | --- |
| Ctrl+N | New session |
| Ctrl+T | Open a terminal in the session's folder. In the browser: new browser tab |
| Ctrl+Shift+T | Reopen the last closed tab |
| Ctrl+J | Jump to a session |
| Ctrl+P | Find a file of the session and open it |
| Ctrl+W | Close the tab (the session keeps running), in the browser too while its page has the keyboard. On a New session page: close the page without starting it |
| Ctrl+Alt+W | Close all editor tabs. With no editor tab open: remove the session from the split view |
| Ctrl+Shift+] | Next tab |
| Ctrl+Shift+[ or Ctrl+Shift+Tab | Previous tab |
| Ctrl+Alt+] | Next tab of the same kind |
| Ctrl+Alt+[ | Previous tab of the same kind |
| Ctrl+Tab | Back to the tab shown before |
| Ctrl+[ | Back in conversation history |
| Ctrl+] | Forward in conversation history |

The list that Ctrl+J opens finds workbenches by name too, those asleep or behind **Show more** included. While nothing is typed in it, Ctrl+1 to Ctrl+6 go straight to one of the recent sessions; each shows its number. Tab opens the choice of projects to list, and Ctrl+Enter goes to **Your turn** when something waits for you there.

Ctrl+[ and Ctrl+] are control input in a terminal, so a terminal that has the keyboard keeps them.

In the terminal of an agent, Shift+Enter puts a new line in the prompt (it is sent as Alt+Enter, which the agents take as a new line) instead of sending the message. A shell terminal keeps Shift+Enter as it is.

With the keyboard on a tab, the Menu key or Shift+F10 opens the tab's menu (the quick commands are under Terminal); Esc closes it and returns to the tab.

## Panes, search and changes

| Keys | What happens |
| --- | --- |
| Ctrl+\\ | Split right (nothing happens when the pane is too narrow to halve) |
| Ctrl+Shift+\\ | Split down (nothing happens when the pane is too low to halve) |
| Ctrl+Shift+W | Close the pane |
| Ctrl+Shift+B | Make the panes the same size |
| Ctrl+Alt+Left | Go to the pane on the left |
| Ctrl+Alt+Right | Go to the pane on the right |
| Ctrl+Alt+Up | Go to the pane above (in the file editor on Windows and macOS: add a cursor above) |
| Ctrl+Alt+Down | Go to the pane below (in the file editor on Windows and macOS: add a cursor below) |
| Ctrl+\` | Go to a tab that shows a terminal, or back (nothing happens when there is none) |
| Ctrl+F | Find in the pane (the chat, the terminal, the browser page, the changes or a file in the editor) |
| Ctrl+Shift+F | Find text in the project's files |
| Ctrl+Shift+L | Show or hide the files, changes and history |
| Ctrl+Shift+D | Show the changes of the session |
| Ctrl+Alt+Shift+C | Copy the relative path of the file selected in the file tree |
| Ctrl+Shift+A | Add a note on the change shown (with the diff in focus) |
| C | Add a note on a diff line |
| Ctrl+Enter or Cmd+Enter | Send the notes to the agent working in the folder (with the changes in focus) |
| Ctrl+L | Go to line in the editor |
| Ctrl+H | Find and replace in the editor |
| Ctrl+/ | Comment the selected lines in the editor, or take the comment marks off (elsewhere it opens the shortcut sheet) |
| Alt+K | Reference the lines selected in the editor in the chat (the file must be saved) |
| Ctrl+Shift+C | Copy the page URL (in the browser) |
| Ctrl+Shift+S | Pick a part of the page (in the browser) |

In the text of a file, the editor also has the keys most code editors share:

- **F3** and **Shift+F3** go to the next and the previous match. The find box can match case, whole words or a regular expression, and look only in the selected lines.
- **Alt+Up** and **Alt+Down** move the line, **Shift+Alt+Up** and **Shift+Alt+Down** copy it, and **Ctrl+Shift+K** deletes it.
- **Ctrl+Enter** and **Ctrl+Shift+Enter** start a new line below and above.
- In a TypeScript, JavaScript, Python, Go, Rust, C# or Java file, **F12** (or Ctrl+click) opens the file that defines the name under the cursor, **Shift+F12** shows the places that use it beside the text, and **Alt+Left** goes back. Out of such a file, F12 opens the developer tools.
- **Ctrl+D** also selects the next place with the same text, and **Ctrl+Alt+Up** and **Ctrl+Alt+Down** add a cursor above and below: what you type goes to each of them.

On macOS, going back is **Control+-** and replace is **Option+Command+F** and the next match is **Command+G**. On Linux, copying a line is **Ctrl+Alt+Shift+Up** or **Down**, and adding a cursor is **Shift+Alt+Up** or **Down**.

## Chat

| Keys | What happens |
| --- | --- |
| Ctrl+Shift+F11 | Show a session started in a terminal as a chat or as its terminal |
| Ctrl+; | Open side chat in a Codex chat, a Claude Code chat started without a terminal, or an Antigravity chat once it has a conversation ID |
| Ctrl+O | Cycle the conversation view (in a Claude chat) |
| Ctrl+Shift+C | Copy the working folder (in a Codex chat) |
| Ctrl+Alt+P | Pin or unpin the focused chat |
| Ctrl+Alt+R | Rename the focused chat |
| Alt+M or Ctrl+Shift+I | Choose the model |
| Ctrl+Shift+E | Choose the effort |
| Ctrl+Shift+M | Choose the permission mode (on a Markdown file: toggle its preview) |
| Enter | Send |
| Enter | In an empty box, answer **Yes** to the chat's permission card, while its **Yes** shows ↵ |
| Shift+Enter | New line |
| Ctrl+Enter or Cmd+Enter | Use the other send action while working (queue, steer, or interrupt and send). With **Send messages with** on, Ctrl+Enter sends and Enter starts a new line, and Ctrl+Alt+Enter is the other send action. In an empty box, it sends the first queued message now while the agent works (or interrupts and sends if it takes one turn at a time) |
| Ctrl+Shift+Enter or Cmd+Shift+Enter | Send all the queued messages now while the agent works, or interrupt and send if it takes one turn at a time |
| Up | On the first line, take the last queued message back; in an empty box with none queued, bring back the previous prompt, and again for the ones before it. Down on the last line of one brought back goes forward to the next |
| Esc | Stop the agent |
| / | Open the list of commands and skills |
| @ | Mention a file in the folder |
| 1 to 9 | Pick the option with that number in a question card (not while typing in a box) |

## Window

| Keys | What happens |
| --- | --- |
| Shift+Esc | Mark all sessions as read (not in a terminal) |
| Ctrl+/ | Keyboard shortcuts (in the text of a file in the editor: comment its lines) |
| Ctrl+, | Settings |
| Ctrl+Alt+1 to 9 | Switch to the workbench in that place |
| Ctrl+Alt+0 | New workbench |
| Ctrl+Shift+Backspace | Remove the workbench under the pointer |
| Ctrl+= | Zoom in |
| Ctrl+- | Zoom out |
| Ctrl+0 | Actual size |
| F6 | Next area: sidebar, conversation, message box, side panel |
| Shift+F6 | Previous area |
| F11 | Full screen |
| F12 | Developer tools |

## Where the list lives

The list is `SHORTCUTS` in `packages/core/src/keyboardShortcuts.ts`. Most shortcuts with an ID work across the window. The editor's **Ctrl+L** and **Alt+K** and the browser's **Ctrl+Shift+C** have IDs so you can change them, but apply only in their own view. Rows without an ID, such as Enter, Up, Esc, `/`, `@` and the diff note keys, are fixed. Editors, viewers and lists also have keys of their own, most of which neither the sheet nor this page lists. When you add or move a shortcut, change it there and here: a unit test (`packages/core/src/keyboardShortcutsDoc.test.ts`) fails when this page and the list name different keys.
