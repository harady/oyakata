// Packaged app exercise on a disposable Windows machine. No data from a signed-in account.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

assert(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' && process.platform === 'win32')
const root = mkdtempSync(join(process.env.RUNNER_TEMP, 'network-'))
const exe = resolve('dist/win-unpacked/Oyakata.exe')
assert(existsSync(exe))
const scenario = process.env.SCENARIO
const online = join(root, 'online')
const list = join(root, 'pulls.json')
const work = join(root, 'sample')
mkdirSync(work)
const agent = join(root, 'sample.cjs')
writeFileSync(agent, [
  "const args=process.argv.slice(2)",
  "if(args.includes('--version')) console.log('codex-cli 0.1.0')",
  "else if(args.includes('login')) console.log('Logged in using ChatGPT')",
  "else if(args.includes('app-server')) require('node:readline').createInterface({input:process.stdin}).on('line',line=>{",
  "const {id,method}=JSON.parse(line); if(id==null)return",
  "const up=require('node:fs').existsSync(process.env.SAMPLE_ONLINE)",
  "const result=method==='account/read'?{account:{planType:'plus'}}:method==='account/rateLimits/read'?{rateLimits:{primary:{usedPercent:17,windowDurationMins:300}}}:{}",
  "console.log(JSON.stringify(method==='account/rateLimits/read'&&!up?{id,error:{code:-1,message:'offline'}}:{id,result}))",
  "})"
].join('\n'))
const commands = {codex:'node "' + agent + '"',claude:'missing-claude',grok:'missing-grok',antigravity:'missing-agy'}
let blocked = false
function block(on) {
  const script = on
    ? "New-NetFirewallRule -Name SampleAppOffline -DisplayName SampleAppOffline -Direction Outbound -Action Block -Program $env:SAMPLE_EXE -RemoteAddress '1.0.0.0-126.255.255.255','128.0.0.0-223.255.255.255','2000::/3' -ErrorAction Stop | Out-Null; Get-NetFirewallProfile | Format-Table Name,Enabled"
    : 'Remove-NetFirewallRule -Name SampleAppOffline -ErrorAction Stop'
  const p=spawnSyncHidden('pwsh.exe',['-NoProfile','-Command',script],{encoding:'utf8',env:{...process.env,SAMPLE_EXE:exe}})
  console.log('Traffic rule',on,p.stdout,p.stderr)
  assert.equal(p.status,0)
  blocked=on
}
const started=Date.now()
const log=(...args)=>console.log(Math.round((Date.now()-started)/100)/10,...args)
let tunnels=[]
const server=createServer((_,res)=>{res.writeHead(403);res.end()})
server.on('connect',(req,client,head)=>{
  const [host,port]=req.url.split(':')
  if(port!=='443'||!['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','registry.npmjs.org'].includes(host))return client.destroy()
  tunnels.push(host)
  const remote=connect(443,host,()=>{
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    if(head.length)remote.write(head)
    remote.pipe(client).pipe(remote)
  })
  remote.on('error',()=>client.destroy())
  client.on('error',()=>remote.destroy())
})
const until=async(fn,ms=20000)=>{
  const end=Date.now()+ms
  while(Date.now()<end){if(await fn())return true; await wait(250)}
  return false
}
async function visit(name,proxy,extra=[]) {
  const dir=join(root,name)
  mkdirSync(dir)
  const base=Object.fromEntries(Object.entries(process.env).filter(([k])=> !/^(node_|github_|gh_|actions_|oyakata_|runner_|.*proxy$)/i.test(k)))
  const env={...base,OYAKATA_HIDDEN:'1',OYAKATA_USER_DATA:dir,DO_NOT_TRACK:'1',OYAKATA_LANGUAGE:'en',
    OYAKATA_SCRATCH_ROOT:join(dir,'Oyakata','scratch'),OYAKATA_SAMPLE_COMMANDS:JSON.stringify(commands),OYAKATA_E2E_PULL_REQUESTS:list,
    SAMPLE_ONLINE:online,CODEX_HOME:join(dir,'codex'),CLAUDE_CONFIG_DIR:join(dir,'claude'),GROK_HOME:join(dir,'grok'),LOCALAPPDATA:join(dir,'local')}
  mkdirSync(env.LOCALAPPDATA)
  const git=(...args)=>assert.equal(spawnSyncHidden('git',['-c','user.name=Test','-c','user.email=test@example.com',...args],{cwd:work}).status,0)
  git('init','-q','-b','main')
  git('commit','--allow-empty','-qm','First')
  const sample=join(dir,'sample')
  git('worktree','add','-q','-b','sample',sample)
  const checks=join(dir,'checks.json')
  writeFileSync(checks,'{"1":[]}')
  env.OYAKATA_E2E_PULL_REQUEST_CHECKS=checks
  writeFileSync(join(dir,'state.json'),JSON.stringify({
    version:2, sessions:[{id:'s_shell',vendor:'shell',cwd:sample,title:'Sample',createdAt:1,existingWorktree:{root:work,path:sample,branch:'sample'}}],
    workbenches:[{id:'wb',name:'Main',layout:{kind:'pane',id:'p',sessionId:'s_shell'}}],activeWorkbenchId:'wb',
    settings:{commands,updateMode:'notify'}
  }))
  if(proxy)env.HTTPS_PROXY=proxy
  tunnels=[]
  const launch=Date.now()
  const app=spawnHidden(exe,['--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',...extra],{env,stdio:['ignore','ignore','pipe']})
  let err=''
  app.stderr.on('data',buf=>{err=(err+buf).slice(-24000)})
  const port=()=>err.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]
  let page,browser
  try {
    assert(await until(port,30000),'No debugging port, exit ' + app.exitCode)
    browser=await chromium.connectOverCDP('http://127.0.0.1:'+port())
    const ctx=browser.contexts()[0]
    page=ctx.pages()[0]??await ctx.waitForEvent('page')
    page.setDefaultTimeout(18000)
    page.on('pageerror',e=>log('Page error',e.message.slice(0,120)))
    await page.locator('.sidebar .session').first().waitFor()
    log(name,'first page ms',Date.now()-launch)
    await page.evaluate(()=>{
      window.samples={alerts:[],max:0,n:0}
      let last=Date.now()
      setInterval(()=>{const now=Date.now();window.samples.max=Math.max(window.samples.max,now-last);last=now;window.samples.n++},500)
      new MutationObserver(changes=>{for(const change of changes)for(const el of change.addedNodes)if(el.nodeType===1 && (el.matches('[role=alert],.toast')||el.querySelector('[role=alert],.toast')))window.samples.alerts.push(el.innerText?.slice(0,80))}).observe(document.body,{childList:true,subtree:true})
    })
    const status=()=>page.evaluate(()=>window.oyakata.updateStatus())
    const summary=async(label)=>log(label,JSON.stringify(await status()).slice(0,170),await page.locator('.usage-bar').allTextContents(),await page.evaluate(()=>window.samples))
    const settled=async()=>!['none','checking'].includes((await status()).kind)
    if(name!=='offline'){
      await until(settled,75000)
      await summary(name)
      log('Stable connections',tunnels)
      tunnels=[]
      await page.evaluate(()=>window.oyakata.setUpdateChannel('latest'))
      await wait(1000)
      await until(settled,65000)
      log('Latest',JSON.stringify(await status()).slice(0,170),'connections',tunnels)
      return
    }
    const reads=async()=>{
      const [prs,version]=await Promise.all([
        page.evaluate(folder=>window.oyakata.pullRequests([folder]),work),
        page.evaluate(()=>window.oyakata.agentUpdate('codex'))
      ])
      log('PR roots',Object.keys(prs).length,'newer CLI',version)
    }
    const local=async n=>{
      const tag='local-'+n
      const term=page.locator('.pane .xterm').first()
      await term.click()
      await page.keyboard.type('Write-Output ("local-" + "'+n+'")')
      await page.keyboard.press('Enter')
      const shell=await until(async()=> (await page.locator('.pane .xterm-rows').first().innerText()).includes(tag),8000)
      const file=join(sample,'example.txt')
      writeFileSync(file,tag)
      const text=await page.evaluate(f=>window.oyakata.readTextFile(f),file)
      assert.equal(text.text,tag)
      const saved=await page.evaluate(([f,t])=>window.oyakata.writeTextFile(f,t+' edited',t,false),[file,tag])
      assert.equal(readFileSync(file,'utf8'),tag+' edited')
      assert.equal((await page.evaluate(f=>window.oyakata.readTextFile(f),file)).text,tag+' edited')
      log('Local',n,'shell',shell,'read and edit verified')
      assert(shell)
    }
    await wait(9000)
    log('Sidebar before',await page.locator('.sidebar .session').allTextContents(),await page.evaluate(()=>document.hidden))
    await local(1)
    await reads()
    await summary('Started')
    await wait(6000)
    assert.equal((await status()).kind,'failed','Expected an offline check')
    await local(2)
    block(false)
    writeFileSync(online,'1')
    writeFileSync(list,JSON.stringify([{headRefName:'sample',state:'OPEN',isDraft:false,title:'Sample',updatedAt:'2026-12-01T00:00:00Z',number:1,url:'https://github.com/example/sample/pull/1'}]))
    log('Traffic restored')
    for(let n=1;n<=2;n++){
      await wait(8000)
      await summary('Recovered '+n)
      log('Sidebar after',await page.locator('.sidebar .session').allTextContents())
      if(n===7)await reads()
    }

    await local(3)
    await page.evaluate(()=>window.oyakata.checkForUpdates())
    await wait(500)
    await until(settled,60000)
    await summary('Manual')
  }finally{
    await page?.evaluate(()=>window.oyakata.menuAction('quit')).catch(()=>{})
    await until(()=>app.exitCode!==null,10000)
    await browser?.close()
    if(app.exitCode===null)app.kill()
    log(name,'closed')
  }
}
try{
  block(true)
  if(scenario==='offline')await visit('offline')
  else{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const url='http://127.0.0.1:'+server.address().port
    await visit('environment',url)
    await visit('explicit',null,['--proxy-server='+url])
  }
}finally{
  if(blocked)block(false)
  server.close()
}
