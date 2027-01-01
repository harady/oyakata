# Workbenches

In Oyakata, a workbench is a named view for one piece of work: the sessions you want in front of you, and how their panes are laid out. Keep one for a release, one for bug triage, one for documentation, and move between them in a click.

On macOS, use Cmd where this page says Ctrl, and Option where it says Alt.

A workbench only decides **what you see**. The sessions themselves keep their own process, folder and conversation, so switching workbenches never stops or restarts anything.

![The workbenches list in the sidebar, with the Release workbench shown](images/workbenches-sidebar.png)

## What a workbench is made of

- A **name** and a **color**.
- A **layout**: how the window is split into panes, which sessions each pane holds as tabs, and which tab each pane shows.
- Nothing else. The session's agent, folder, conversation and status belong to the session.

Because of that, one session can be in several workbenches at once, and removing a workbench never removes a session.

## The workbenches list

The **Workbenches** section of the sidebar lists them. The one on screen is in bold. Each row shows:

- a colored dot (its color);
- its name;
- a session count when the workbench has sessions and its list is collapsed. Click the arrow at the left to list them, and click a session there to bring it into view;
- a badge when a session in it needs your approval or is waiting for you, so you can tell from another workbench that something wants you.

The name of the workbench on screen is also shown in the top bar.

## Order

The **⚙** beside **Workbenches** chooses how the list is ordered:

- **Manual** (as at first): the order you arrange. Drag a workbench to move it.
- **Recently used**: the one on screen first, then the one you were in before it. The rows do not move while the pointer is on the list.
- **By name**.

In the **Projects** list, a colored dot beside each session says which workbenches show it. Hover a session to read their names; a session in none of them says so.

## Groups

To gather workbenches under a heading, right-click one and choose **Move to group → New group…**, then type a name. Put others in it from the same menu, or drag them onto the heading. **Take out of its group** puts one back in the list above.

Click a heading to fold it. It then says how many workbenches it holds and how many wait for you, and the one a window shows stays visible.

To keep the list short without stopping anything, choose **Move to “Show more”** from a workbench's menu. Its sessions keep running, and the **Show more** row says how many replies or approvals wait behind it. **Return to the list** brings it back.

## Create one

Click **+** beside **Workbenches**, or press **Ctrl+Alt+0**. A new workbench is named "Workbench 2", "Workbench 3" and so on, takes the next unused color, and opens with two empty panes side by side.

## Fill it

- Click a session in the **Projects** list to show it in the pane you last used.
- Or drag a session onto a pane. Dropping it on a pane's edge opens a new pane there.
- **New session** adds the new session to the workbench you are in.
- To move a pane with all its tabs, drag the empty space beside the **+** in its header; this works with one tab too. Drop it in the middle of another pane to swap the two, or on an edge to put it on that side. While you drag over the middle, it says **Swap places** for a pane and **Add as a tab** for a tab. Dragging a tab moves just that tab. When it was alone in its pane, that pane closes as the tab joins another; **Undo** in the note that follows gives it back its pane, where it was.

To go to the pane on one side and write there at once, press **Ctrl+Alt** with an arrow key (**Cmd+Option** on a Mac; on Linux with GNOME, [choose other keys](keyboard-shortcuts.md)).

You can split, resize and re-arrange the panes freely. The layout is saved as you change it.

## Switch

Click a workbench in the sidebar, or press **Ctrl+Alt+1** to **Ctrl+Alt+9** to go to the one in that place of the list, in the order it shows them (those behind **Show more** come last). To go to one by its name, press **Ctrl+J** and type some of it. Each workbench comes back as you left it, with the same panes and the same tab in each. Sessions in the workbench you left keep running, and keep reporting their status in the list. In the **Projects** list, the projects holding the sessions of the workbench you switched to are opened, even if you had folded them before.

![Bug triage on screen after a click in the list](images/workbenches-switched.png)

## Rename, color

Double-click a workbench to rename it, or right-click it and choose **Rename…**. The same menu has a row of colors; the color is the dot you see in the list, in the top bar and beside the sessions in **Projects**.

![A workbench's right-click menu](images/workbenches-menu.png)

## Make another in the same shape

For a job like one you did before, right-click its workbench and choose **New one in the same shape**. The new workbench comes right below it, in the same group, and has the same panes at the same sizes, with a New session page for each session: its folder, agent and account are chosen, so you can start with the first message. A session that had a worktree of its own gets a new one. Pages you have not used yet are there again after Oyakata restarts; close the ones you do not need. The conversations are not copied, nor the files and web pages that were open beside them.

## Move a tab to another workbench

To pass a session on to another job, right-click its tab, choose **Move to workbench**, and pick one from the list, or **New workbench**. The session runs on as it is, and you stay on the workbench you are looking at.

- There, the session takes an empty pane, or a new pane beside the largest one. In a window too small for that, it becomes a tab of the pane last used there.
- **Undo** in the note that follows puts the tab back in its pane, at its place.
- A workbench that already has the session says **Already shows it**. Choosing it only takes the tab out of this one.
- A workbench whose last tab you move stays, with an empty pane.
- Sleeping workbenches are not in the list. Tabs of files and web pages cannot be moved this way.

To choose the place yourself, drag the tab onto a workbench in the sidebar and hold it there for a moment. That workbench opens, and you drop the tab in it as you would in its own: at the side of a pane, in its middle, or among the tabs. You stay there, and **Undo** works as above.

- Letting go before it opens does nothing. After that, press Esc, or let go where nothing takes the tab, to go back to the workbench you came from.
- A workbench behind **Show more** does not open this way, nor does one that another window shows.

## Open in its own window

Right-click a workbench that is not on screen in any window and choose **Open in new window** to see two workbenches side by side, for example on two monitors. If the workbench is already open in another window, the menu offers **Go to its window**. Clicking its name also goes to that window. The windows you leave open when you quit open again at the next start, each with its workbench.

A single session can have a window too: right-click its tab and choose **Move to new window**, or drag the tab out of the window. The session runs on as it is, and the window shows it on a workbench made for it, named after the session. **Move back to main window** in the same menu, or closing the window, puts the tab back in the pane it came from. If it was alone there, its pane closed as it left, and it opens again where that pane was, with every pane as large as before. If you split, moved, resized or closed other panes there meanwhile, those stay as you left them, and it opens beside the pane it was beside; when that is gone too, the tab goes to the pane in use there. This holds after Oyakata restarts. You can also drag its tab onto the tabs or a pane of another window. If you split that window, or open a file or a browser tab in it, it becomes a workbench like any other: closing the window leaves it in the list. So does closing it while the workbench the tab came from sleeps, which the tab would wake.

## Sleep

A workbench you are not looking at still runs its sessions. When you are done with one for a while, right-click it and choose **Sleep**. This stops its sessions to free memory and CPU. Their conversations are kept, and they do not start when the app opens. A command running in a plain terminal stops too, so save your work first.

- A session that another awake workbench also shows keeps running.
- A sleeping workbench leaves the list for **Show more** at its end. There it is marked **Sleeping**. Opening it wakes it, returns it to the list, and starts its stopped sessions again: an agent that can resume continues its conversation, and a plain terminal opens as a new shell.
- A workbench on screen in a window can't be put to sleep: **Sleep** is shown dimmed in its menu, and says so.

## Archive

When a job is done, right-click its workbench and choose **Archive workbench**. This stops its sessions and puts the workbench away whole: its name and color, how its panes and tabs were arranged, and its sessions. **Undo** in the note that follows brings it back at once.

Later, open **Archived** at the end of the sidebar. Each workbench is one row there, with the day it was put away, the last one first. Click a row to see its sessions, and a session to read its conversation. To go on with the job, right-click the row and choose **Restore workbench**: it returns to the list, arranged as it was, and an agent that can resume continues its conversation.

- Oyakata asks first, by name, when a session is working or waits for your answer, when there is an answer you have not read, and when a scheduled task goes on in one of its chats. Such a task stops at its next time, and stays stopped after you restore the workbench. Files you have not saved are asked about too; if you keep them, nothing is put away.
- A session that another workbench also shows is not stopped or archived. It is shown in both again once you restore this one.
- Worktrees and their changes stay where they are. A command running in a plain terminal stops, and a restored terminal opens as a new shell.
- An agent may delete its own old conversations: Claude Code does so after 30 days unless you change that in its settings. The archive then still has the name, the day and the sessions, but the conversation can no longer be read or continued.
- **Remove…** in the same menu removes the row and its sessions. A session that has a worktree asks before its files go.
- The last workbench, and a bot's own, cannot be archived. A workbench open in another window is archived from there.

## Remove

Click **×** on a workbench's row, or right-click it and choose **Remove…**, then confirm. **Ctrl+Shift+Backspace** asks the same about the workbench under the pointer, unless you are typing in a box. Its sessions keep running; they are only no longer shown there, and they stay in the **Projects** list. The last workbench cannot be removed. A workbench open in another window is removed from there.

## From a session's terminal

An agent can list, rename and make workbenches, and show more sessions on one, with the `oyakata` command: see [`oyakata workbench`](cli.md#workbenches).

## See also

- [Keyboard shortcuts](keyboard-shortcuts.md)
