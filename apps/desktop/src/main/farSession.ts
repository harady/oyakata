// What a session on another machine needs besides the host that runs it (see farParts.ts): the
// environment its person has there, and files of its own, such as the settings that give an agent
// the addresses of that host's hooks.

import { QUIET_MS, runFar, told, type FarReady, type StartFar } from './farParts'

const MARK = 'oyakata env'

/**
 * Prints the plain environment there, then that of the person's own shell, started as a terminal
 * starts it (interactive and as a login shell: what adds an agent's folder to PATH may be in the
 * startup file of either). For Node, with how long the shell may take. The shell gets a session of
 * its own: an interactive one that finds a terminal it is not at the front of, as in WSL, waits for its
 * turn there without end. As farParts.ts's: nothing in it that a shell reads inside single quotes.
 */
export const SAY_ENV =
  'const {spawn}=require("node:child_process");let shell="";try{shell=require("node:os").userInfo().shell||""}catch{}' +
  `const say=(name,text)=>process.stdout.write(["","${MARK} "+name,text,"${MARK} end",""].join(String.fromCharCode(10)));` +
  'say("plain",Object.entries(process.env).map(([k,v])=>k+"="+v).join(String.fromCharCode(0)));' +
  `const c=spawn(shell||process.env.SHELL||"/bin/sh",["-i","-l","-c","echo; echo ${MARK} shell; /usr/bin/env -0; echo; echo ${MARK} end"],{stdio:["ignore","inherit","ignore"],detached:true});` +
  'const timer=setTimeout(()=>{try{process.kill(-c.pid,"SIGKILL")}catch{}},Number(process.argv[1]));' +
  'c.on("error",()=>clearTimeout(timer));c.on("exit",()=>clearTimeout(timer))'

/** How long the shell's startup files may take. */
const SHELL_MS = 20_000

/** Of the shell itself, of the terminal it has not, and of the connection it was asked through, which is gone by the time a session runs. */
const LEAVE = new Set(['_', 'SHLVL', 'PWD', 'OLDPWD', 'TERM', 'SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY', 'SSH_ORIGINAL_COMMAND', 'WSL_INTEROP'])

function section(said: string, name: string): Record<string, string> | null {
  const head = `\n${MARK} ${name}\n`
  const from = said.indexOf(head)
  const to = from < 0 ? -1 : said.indexOf(`\n${MARK} end`, from)
  if (to < 0) return null
  const env: Record<string, string> = {}
  for (const entry of said.slice(from + head.length, to).split('\0')) {
    const at = entry.indexOf('=')
    if (at > 0) env[entry.slice(0, at)] = entry.slice(at + 1)
  }
  return env.PATH ? env : null
}

/** The environment SAY_ENV printed, among whatever else startup files print; null when it holds none. */
export function readFarEnv(said: string): Record<string, string> | null {
  const plain = section(said, 'plain')
  const env = section(said, 'shell') ?? plain
  if (!env) return null
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (!LEAVE.has(name)) out[name] = value
  // An SSH agent passed on with the connection goes with it; one the startup files set stays.
  if (plain?.SSH_CONNECTION && plain.SSH_AUTH_SOCK === out.SSH_AUTH_SOCK) delete out.SSH_AUTH_SOCK
  return out
}

/**
 * The environment the person's programs have on a machine, for a session's program started there
 * without a shell. Startup files can take seconds: asked for once for each connection.
 */
export async function farEnv(start: StartFar, far: Pick<FarReady, 'node'>, shellMs = SHELL_MS): Promise<Record<string, string>> {
  const said = await runFar(start, [far.node, '-e', SAY_ENV, String(shellMs)], null, shellMs + QUIET_MS)
  const env = readFarEnv(said.said)
  if (!env) throw new Error(`The environment there could not be read: ${told(said)}`)
  return env
}

/** A file of a session's. `run`: a program, started by its name. */
export interface FarFile {
  text: string
  run?: boolean
}

/** Writes and removes sessions' files, for Node: the folder that holds a folder for each session; what to do is its input. */
export const KEEP_FILES =
  'const f=require("node:fs"),p=require("node:path"),dir=process.argv[1];' +
  'let s="";process.stdin.setEncoding("utf8").on("data",(d)=>{s+=d}).on("end",()=>{' +
  'const {only,id,files}=JSON.parse(s);' +
  'f.mkdirSync(dir,{recursive:true,mode:0o700});' +
  'if(only)for(const name of f.readdirSync(dir)){if(only.includes(name))continue;void f.promises.rm(p.join(dir,name),{recursive:true,force:true})}' +
  'if(id){const to=p.join(dir,id);f.mkdirSync(to,{recursive:true,mode:0o700});' +
  'for(const [name,file] of Object.entries(files)){const at=p.join(to,name),part=at+".part";f.writeFileSync(part,file.text,{mode:file.run?0o700:0o600});f.renameSync(part,at)}}' +
  'console.log("oyakata done")})'

type FarHome = Pick<FarReady, 'node' | 'data'>
const PLAIN_NAME = /^\w[\w.-]*$/

async function keepFiles(start: StartFar, far: FarHome, what: object, quietMs: number): Promise<void> {
  const r = await runFar(start, [far.node, '-e', KEEP_FILES, `${far.data}/sessions`], [JSON.stringify(what)], quietMs)
  if (r.code !== 0 || !r.said.includes('oyakata done')) throw new Error(`The session's files could not be written there: ${told(r)}`)
}

/** Writes a session's files on a machine, open to their user only, and gives the folder they are in there. */
export async function putFarFiles(start: StartFar, far: FarHome, sessionId: string, files: Record<string, FarFile>, quietMs = QUIET_MS): Promise<string> {
  for (const name of [sessionId, ...Object.keys(files)]) if (!PLAIN_NAME.test(name)) throw new Error(`Not a file's name: ${name}`)
  await keepFiles(start, far, { id: sessionId, files }, quietMs)
  return `${far.data}/sessions/${sessionId}`
}

/** Removes the files there of every session but these: those that ended while the app was away too. */
export async function keepFarFilesOf(start: StartFar, far: FarHome, sessionIds: readonly string[], quietMs = QUIET_MS): Promise<void> {
  await keepFiles(start, far, { only: sessionIds }, quietMs)
}
