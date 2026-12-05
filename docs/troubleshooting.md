# Troubleshooting on Windows

## The app feels slow

1. Open **Settings → General → Memory usage** and select **Measure memory usage**. Compare the computer's free memory with its total memory. The other number sums the working sets of the app's Electron processes. Shared pages may be counted more than once, and the session host and agents have their own processes.
2. Open Windows Task Manager with **Ctrl+Shift+Esc**. Sort the Processes list by CPU or Memory. Check what stays busy while you wait and whether an agent, build, or browser tab is responsible.
3. Close built-in browser tabs you have finished with. Closing a session tab leaves its agent running. When an agent is no longer needed, save any work and stop or archive the session so its process can exit.

## Prepare a problem report

Use **Help → Copy problem report template** to copy the version and build details along with places to describe what happened. Add the steps to reproduce the problem and what you expected. If the problem came up just after an update, include the previous version if you know it.

Use **Help → Open logs folder** to find the local logs. Review any lines you want to share and remove personal paths, project names, and credentials before attaching them. The template is copied locally. Share it using the support channel where you normally report a problem.
