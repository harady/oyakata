import {appendFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import { createInterface } from 'node:readline'
import {randomUUID} from 'node:crypto'
const args=process.argv.slice(2)
if(args.includes('models') && !args.includes('app-server')) console.log('You are logged in with test@example.com')
if(args.includes('--version')) console.log('codex-cli 0.179.0')
if(args.join(' ')==='login status'){
 
 console.log('Logged in using ChatGPT')
}
if(args.includes('app-server')){
 let threadId=randomUUID()
 const send=data=>console.log(JSON.stringify(data))
 for await(const raw of createInterface({input:process.stdin})){
 const m=JSON.parse(raw)
 if(m.id==null)continue
 const reply=result=>send({id:m.id,result})
 const notify=(method,params)=>send({method,params:{threadId,...params}})
 switch(m.method){
 case 'initialize':reply({userAgent:'test/0.179.0'});break
 case 'account/read':reply({account:{type:'chatgpt',planType:'plus'}});break
 case 'account/rateLimits/read':reply({rateLimits:{primary:{usedPercent:17,windowDurationMins:300}}});break
 case 'thread/start':case 'thread/resume':
 threadId=m.params.threadId||threadId
 reply({thread:{id:threadId,cwd:m.params.cwd,turns:[]},model:'sample',approvalPolicy:'on-request',sandbox:{type:'workspaceWrite'}});break
 case 'thread/read':reply({thread:{id:m.params.threadId,cwd:process.cwd(),turns:[],status:{type:'idle'}}});break
 case 'turn/start':{
 const answer=m.params.input[0].text.replace('Hello','Reply')
 const turnId=randomUUID(),turn={id:turnId,status:'inProgress',items:[]}
 reply({turn}); notify('turn/started',{turn})
 const dir=join(process.env.CODEX_HOME,'sessions','2026','12','19')
 mkdirSync(dir,{recursive:true})
 const save=(type,payload)=>appendFileSync(join(dir,'rollout-2026-12-19T12-00-00-'+threadId+'.jsonl'),JSON.stringify({timestamp:new Date().toISOString(),type,payload})+'\n')
 save('event_msg',{type:'task_started',turn_id:turnId})
 save('response_item',{type:'message',role:'user',id:'u-'+turnId,content:[{type:'input_text',text:m.params.input[0].text}]})
 if(JSON.stringify(m.params.input).includes('echo')){
 send({id:333,method:'item/commandExecution/requestApproval',params:{threadId,turnId,itemId:'cmd',command:'echo Hello',reason:'Print a greeting.'}})
 }else{
 notify('item/agentMessage/delta',{turnId,itemId:'hello',delta:answer})
 save('response_item',{type:'message',role:'assistant',id:'hello',content:[{type:'output_text',text:answer}]})
 save('event_msg',{type:'task_complete',turn_id:turnId})
 notify('item/completed',{turnId,item:{id:'hello',type:'agentMessage',text:answer}})
 notify('turn/completed',{turn:{...turn,status:'completed'}})
 } break }
 default:reply({})
 }
 }
}
