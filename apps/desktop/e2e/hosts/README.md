# Session hosts of earlier versions

An installed app goes on with the session host an earlier version left running, as long as that host is not older than the number in [`hostRenewal.ts`](../../src/shared/hostRenewal.ts) allows. The oldest host it may meet is kept here, so that the checks can run against it:

```
pnpm e2e host-runs-on                             the app updated while this host ran on
OYAKATA_E2E_HOST=0.1.11 pnpm e2e chat session-send   any other check, with this host in place of the app's own
gh workflow run screen-checks.yml -f host=0.1.11     every check so, on GitHub's machines
```

`0.1.11.cjs` is the host of Oyakata 0.1.11, bundled by itself from its sources, comments left out. It is made, never edited by hand:

```
node scripts/host-changes.mjs --keep 0.1.11 <a folder with the sources of that version>
```

When `HOST_RENEWAL` is raised, the hosts before it are never met again: put the host of the version that raised it here, and take the older one away.
