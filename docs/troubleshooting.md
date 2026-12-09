# Troubleshooting on Windows

## The app feels slow

1. Open **Settings → General → Memory usage** and select **Measure memory usage**. Compare the computer's free memory with its total memory. The other number sums the working sets of the app's Electron processes. Shared pages may be counted more than once, and the session host and agents have their own processes.
2. Open Windows Task Manager with **Ctrl+Shift+Esc**. Sort the Processes list by CPU or Memory. Check what stays busy while you wait and whether an agent, build, or browser tab is responsible.
3. Close built-in browser tabs you have finished with. Closing a session tab leaves its agent running. When an agent is no longer needed, save any work and archive the session (right-click it in the sidebar, then **Archive**), which stops its process.

## An agent is not signed in

On the **New session** page, an agent that is not signed in is marked **Not signed in**. When you pick it, a line under the list says what to do, for example **Run `codex login` in a terminal to sign in.** Settings → Agents shows the same state for each agent.

1. Open any terminal, including a Shell session in Oyakata, and run the command the line gives. [Agents](agents.md) lists the sign-in command of each agent.
2. Finish the sign-in the program asks for.
3. Come back to the **New session** page: Oyakata checks again by itself when the window gets the focus. If it still shows **Not signed in**, select **Check again** in **Settings → Agents**.

Oyakata never signs in for you and never handles the agent's credentials. It runs the program you installed, so the sign-in is the one the program keeps itself. For the agents whose sign-in cannot be checked from outside, the app says **Could not check**: the agent may still start, and it will ask you to sign in when it does. Select **Check again** to read it once more.

## An agent is not found

An agent that cannot be found is marked **Not installed**, and the line under the list says that the program is not installed here, with a link to the vendor's own setup guide. In **Settings → Agents**, the agent's row says that the command was not found.

1. Install the agent by following the vendor's guide. [Agents](agents.md) links each one.
2. Open a terminal and run the command by name, such as `claude --version`. If the terminal does not find it either, the program is not on your `PATH`: fix that first. A terminal that was already open before the install may need to be reopened.
3. If Oyakata was open during the install, select **Check again** in **Settings → Agents**. If the program is still not found, choose **Quit completely** (closing the window is not enough) and start Oyakata again.
4. If the program lives somewhere else, or has a different name on your computer, set its command in **Settings → Agents**. Use the full path or the name your terminal finds.

If the command runs in your terminal but the app still says it was not found, check that the command in Settings → Agents is the one you ran, and that it does not need a shell alias, which the app does not read.

## Prepare a problem report

The **Help** menu is in the ☰ menu at the left of the top bar.

Use **Help → Copy problem report template** to copy the version and build details along with places to describe what happened. Add the steps to reproduce the problem and what you expected. If the problem came up just after an update, include the previous version if you know it.

**Help → Save diagnostic bundle…** puts one zip file together to attach. It holds:

- `about.txt`: the version and build, the versions of the agents in use, and for each session its agent, status, view and model.
- `main.log` and `main.old.log`: the app's own record of what went wrong. It does not record conversations or the contents of files, but it keeps the error messages of agents and programs, which may name files.

In the bundle, session and workbench names, your user name, mail addresses, repository names on GitHub, the folder names in paths, and anything that looks like a key are hidden. It shows what goes in, and lets you read the files, before you choose where to save it. Hiding is done by pattern, so read the files before you attach them.

**Help → Open logs folder** opens the logs themselves. In them your home folder is written as `~` and keys are masked, but other folder and project names are not: remove what you do not want to share.

Nothing is sent for you: report the problem in an [issue](https://github.com/harady/oyakata/issues), with what you chose to attach.
