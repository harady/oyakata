# Bots

A bot is a session that keeps its role and what it learns from one conversation to the next. Use one for a standing job, such as keeping the docs true.

![The Create a bot dialog filled in from the Docs keeper template](images/bot-from-template.png)

## Make a bot from a template

1. In the sidebar, choose **New bot** in the **Bots** group. (The group appears once a first session has started. With no bot made yet, it shows this line. Once you have started a session, it also has **Hide this group**, which removes it; and **Settings → Appearance → Show Bots in the sidebar** brings it back.)
2. Next to **Start from**, choose the chip that says **No template**. The menu lists **Loose ends**, **Docs keeper**, **Code reviewer**, **Front desk** and **Session watcher**; choose one. It fills in **Name** and **Role**, and you can change both.
3. Under **Folders it works in**, choose **Add folder…** for each folder the bot should read and change.
4. Choose its **Agent** (Claude Code or Codex), **Model** and **Permissions**, then **Create**.

To make one from scratch, leave **Start from** on **No template** and write the **Name** and **Role** yourself.

## Wake a bot on a schedule

1. Right-click the bot and choose **New task** (the same button is in **Bot settings…**, under **Waking by itself**).
2. The task is already for that bot. From **Scheduled** → **New task**, choose it next to **Agent**, under the **Bots** heading.
3. Write **What to do**, then set **When** (every hour, every day, weekdays, chosen days, cron or manual) and choose **Save**.

At each run the bot gets that text as if a message had come in for it. It wakes after thirty seconds, within its wake and usage limits, and no new session starts.

To see what the bot did, right-click it and choose **Open its work conversation**. This is separate from your chat with the bot. Under **Runs**, **Open session** appears beside the most recent run delivered to the bot, even if a later run was skipped. A run whose turn ended with an error, such as a sign-in that ran out, shows as **Failed** with the reason. One the usage limit stopped shows as **Limit reached** and is given to the bot again once the limit resets.

## What a bot keeps

- Oyakata makes a folder for each bot under `bots` in its data folder. For example, the first **Docs keeper** uses `bots/docs-keeper`. Its chat does not ask whether you trust that folder, unless something else was put in it before the bot first started or another folder has taken its place. A bot made with an earlier version asks once.
- At each conversation start, Oyakata restores the role you set in `AGENTS.md` so the bot cannot change it permanently, and loads the bot's notes in `MEMORY.md`.
- To read the notes, right-click the bot, choose **Bot settings…**, then **Open its memory**. If you change the role in **Bot settings…**, it takes effect in the next conversation.
- To recover notes after a tidy, open **Memory history** in **Bot settings…**, choose a date and check the preview. **Restore this version** replaces `MEMORY.md` immediately. The previous contents become the newest entry, so you can restore them too. Topic files stay as they are. If the bot changed its notes in the meantime, review the latest version before trying again.
- A bot runs with the default account of its agent. Once you have added another in **Settings → Agents**, the line under its conversation says so.
- Open a bot from the **Bots** group to see its workbench. Sessions it starts appear beside your conversation. To have the conversation in another workbench too, drag the bot's row onto a pane there, or choose **Show in this workbench** from its menu.

More about what a bot may do and how often it wakes is in [Features](features.md#bots).
