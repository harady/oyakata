// The list of running processes on macOS and Linux, as `ps` tells it. Kept apart from testData.mjs,
// which starts things when imported, so this can be tested on any system.

/**
 * What `ps` is asked. Only columns both systems have: macOS has no `etimes` (seconds), so the time
 * since the start is read from `etime`. `-ww` keeps command lines whole, however long: a folder named
 * past the cut would look unused.
 */
export const PS_ARGS = ['-ww', '-eo', 'pid=,ppid=,etime=,stat=,args=']

/** The seconds in `etime`'s form, `[[days-]hours:]minutes:seconds`. */
function seconds(days, hours, minutes, secs) {
  return ((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes)) * 60 + Number(secs)
}

/** The processes in what `ps` printed. Those that have ended (zombies, Z) are left out: they run nothing. */
export function parsePs(text) {
  return text
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)\s+(\S+)\s+(.*)$/.exec(line))
    .filter((m) => m && !m[7].startsWith('Z'))
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), age: seconds(m[3], m[4], m[5], m[6]), cmd: m[8] }))
}
