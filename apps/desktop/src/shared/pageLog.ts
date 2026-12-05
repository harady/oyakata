/**
 * How a window's page starts a warning meant for the app's log: the main process writes such a
 * warning there, without this mark, as one of its own (see startLog in appLog.ts). Other things a page
 * writes to its console stay out of the log.
 */
export const FOR_THE_LOG = 'For the log: '
