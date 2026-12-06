const $=id=>document.getElementById(id);
const statusNames={held:'Awaiting review',queued:'Queued',sending:'Sending',sent:'Accepted by Gmail',failed:'Failed',uncertain:'Uncertain — check Gmail',cancelled:'Cancelled'};
const time=value=>value?new Date(value*1000).toLocaleString():'Not yet';
export const bytes=value=>Number.isFinite(value)?(value<1024?value+' B':value<1048576?(value/1024).toFixed(1)+' KiB':value<1073741824?(value/1048576).toFixed(1)+' MiB':(value/1073741824).toFixed(2)+' GiB'):'Unavailable';
const percent=value=>Number.isFinite(value)?value.toFixed(1)+'%':'Unavailable';
const duration=value=>Number.isFinite(value)?Math.floor(value/86400)+'d '+Math.floor(value%86400/3600)+'h '+Math.floor(value%3600/60)+'m':'Unavailable';
function node(tag,text,className){const item=document.createElement(tag);if(text!=null)item.textContent=String(text);if(className)item.className=className;return item;}
function text(id,value){$(id).textContent=value??'—';}
function rows(id,values){
  const container=$(id);container.replaceChildren();
  for(const [label,value] of values){const row=node('div',null,'ops-detail');row.append(node('span',label),node('strong',value??'Unavailable'));container.append(row);}
}
function meter(label,value,note){
  const row=node('div',null,'usage-row'),line=node('div',null,'usage-label');line.append(node('strong',label),node('span',percent(value)));
  const progress=node('progress');progress.max=100;if(Number.isFinite(value))progress.value=Math.max(0,Math.min(100,value));progress.setAttribute('aria-label',label);
  row.append(line,progress);if(note)row.append(node('small',note));return row;
}
function metrics(id,values){
  $(id).replaceChildren(...values.map(([label,value,foot,tone])=>{const card=node('article',null,'metric-card '+(tone||''));card.append(node('p',label,'eyebrow'),node('strong',value,'metric-value'),node('p',foot,'ops-note'));return card;}));
}
function button(label,fn,className='button button-secondary'){
  const item=node('button',label,className);item.type='button';item.addEventListener('click',fn);return item;
}
export function safePreview(html){
  const template=document.createElement('template');
  template.innerHTML=html;
  const parsed=template.content;
  parsed.querySelectorAll('script,iframe,object,embed,link,base,meta,form,input,button,textarea,select,video,audio,source').forEach(item=>item.remove());
  for(const item of parsed.querySelectorAll('*'))for(const attribute of [...item.attributes]){
    if(/^on/i.test(attribute.name)||['href','src','srcset','action','formaction','poster','background','xlink:href'].includes(attribute.name.toLowerCase()))item.removeAttribute(attribute.name);
  }
  const policy="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; form-action 'none'; base-uri 'none'";
  return '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="'+policy+'"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;font-family:Arial,Helvetica,sans-serif;color:#181715;background:#faf8f5">'+template.innerHTML+'</body></html>';
}

export function createOperations({api,toast,discovery,isSignedIn=()=>true}){
  let view='overview',generation=0,busy=false,shop=null,job=null,offset=0,remoteOffset=0,remoteBusy=false;
  let history=[];
  const controls=['shopSync','shopMode','shopPause','shopNext','shopPrevious'];
  function clear(){
    generation++;busy=false;remoteBusy=false;shop=null;job=null;history=[];offset=0;remoteOffset=0;
    if($('mailReview').open)$('mailReview').close();$('reviewHtml').srcdoc='';$('reviewText').textContent='';
    for(const id of ['systemMetrics','cpuCores','cpuHistory','systemSensors','systemDisks','systemMemory','systemIdentity','systemConnection','systemNetwork','systemServices','shopMetrics','shopConnection','shopSending','shopMessages','shopBacklog','reviewMetadata','reviewActions'])$(id).replaceChildren();
    text('systemNotice','Connect to the Pi to load live readings.');text('shopNotice','Connect to the Pi to load storefront mail.');text('shopConnectionBadge','Not checked');
    for(const id of [...controls,'remoteNext','remotePrevious'])$(id).disabled=true;
  }
  function notice(id,message,bad=false){text(id,message);$(id).classList.toggle('ops-warning',bad);}
  function unavailable(message){
    generation++;busy=false;remoteBusy=false;shop=null;job=null;
    if($('mailReview').open)$('mailReview').close();$('reviewHtml').srcdoc='';
    notice('systemNotice','Readings are unavailable or stale. '+message,true);notice('shopNotice','Mail controls unavailable. '+message,true);
    text('shopConnectionBadge','Unavailable');for(const id of [...controls,'remoteNext','remotePrevious'])$(id).disabled=true;
  }
  async function act(fn){try{await fn();}catch(error){toast(error.message,true);}}
  function chart(){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 500 100');svg.setAttribute('role','img');svg.setAttribute('aria-label','CPU in green and RAM in blue, recent samples from zero to one hundred percent');
    for(const [field,color] of [['cpu','#c2f070'],['ram','#8db4ff']]){
      const line=document.createElementNS(svg.namespaceURI,'polyline');line.setAttribute('fill','none');line.setAttribute('stroke',color);line.setAttribute('stroke-width','2');
      line.setAttribute('points',history.map((sample,index)=>`${index*500/Math.max(1,history.length-1)},${100-Math.max(0,Math.min(100,sample[field]??0))}`).join(' '));svg.append(line);
    }
    $('cpuHistory').replaceChildren(svg,node('small','CPU · green     RAM · blue'));
  }
  function renderSystem(data){
    const host=data.host,backend=data.backend||{};
    notice('systemNotice',data.message||'Live host snapshot · '+time(host?.sampled_at),data.stale);
    const cpu=host?.cpu||{},memory=host?.memory||{},sensors=host?.sensors||{};
    const root=host?.disks?.find(d=>d.mount==='/')||host?.disks?.[0];
    const soc=sensors.temperatures?.find(s=>s.name==='SoC (firmware)')||sensors.temperatures?.[0];
    metrics('systemMetrics',[
      ['CPU usage',percent(cpu.percent),(cpu.cores?.length||'—')+' cores · host total'],
      ['Memory',percent(memory.percent),bytes(memory.used)+' / '+bytes(memory.total)],
      ['System storage',percent(root?.percent),root?bytes(root.free)+' free · '+root.mount:'Host monitor required'],
      ['SoC temperature',soc?soc.celsius+' °C':'Unavailable',soc?.name||'No exposed sensor']
    ]);
    text('cpuClock',cpu.mhz?cpu.mhz+' MHz':'Clock unavailable');
    $('cpuCores').replaceChildren(...(cpu.cores||[]).map((value,index)=>meter('Core '+index,value)));
    if(host&&!data.stale&&Number.isFinite(cpu.percent)){
      if(history.at(-1)?.at!==host.sampled_at){history.push({at:host.sampled_at,cpu:cpu.percent,ram:memory.percent});history=history.slice(-60);}
      chart();
    }
    rows('systemSensors',[...(sensors.temperatures||[]).map(s=>[s.name,s.celsius+' °C']),...(sensors.fans||[]).map(f=>[f.name,f.rpm+' RPM'])]);
    if(!$('systemSensors').childElementCount)$('systemSensors').append(node('p','No readable temperature or fan sensors.','ops-note'));
    const throttle=sensors.throttle;
    text('systemThrottle',!throttle?.raw?'Power/throttle flags unavailable.':'Current: '+(throttle.current.join(', ')||'No flags')+'. Since boot: '+(throttle.since_boot.join(', ')||'No flags')+' ('+throttle.raw+').');
    $('systemDisks').replaceChildren(...(host?.disks||[]).map(d=>meter(d.mount+' · '+d.device,d.percent,bytes(d.used)+' used / '+bytes(d.total)+' · '+d.filesystem)));
    rows('systemMemory',[['Available RAM',bytes(memory.available)],['Swap',bytes(memory.swap_used)+' / '+bytes(memory.swap_total)],['MailForge DB + journal',bytes(backend.database_bytes)],['Backend container RAM',bytes(backend.container_memory_used)+' / '+bytes(backend.container_memory_limit)]]);
    rows('systemIdentity',[['Hostname',host?.hostname],['Hardware',host?.model],['Operating system',host?.os],['Kernel',host?.kernel],['Pi uptime',duration(host?.uptime_seconds)],['Last Pi boot',host?time(host.booted_at):'Unavailable'],['Backend uptime',duration(backend.uptime_seconds)],['Backend started',time(backend.started_at)],['Load · 1 / 5 / 15 min',cpu.load?.join(' / ')||'Unavailable']]);
    const record=discovery();
    rows('systemConnection',[['Signed API URL',record?.backend_url||'Unavailable'],['Discovery updated',record?time(record.updated_at/1000):'Unavailable'],['Host tunnel URL',(host?.public_urls||[]).join('\n')||'No tunnel reported']]);
    const network=[];
    for(const [name,info] of Object.entries(host?.network||{})){
      network.push([name+' · '+info.state,info.addresses?.join('\n')||'No address'],['↓ received / ↑ sent',bytes(info.rx_per_second)+'/s / '+bytes(info.tx_per_second)+'/s'],['Traffic since interface reset',bytes(info.received)+' ↓ / '+bytes(info.sent)+' ↑']);
    }
    rows('systemNetwork',network);
    rows('systemServices',(host?.services||[]).flatMap(s=>[[s.name,s.active+' · '+s.state],['Last activation',s.started||'Unavailable'],['Automatic restarts',s.restarts]]));
  }
  function renderRemote(remote){
    const counts=remote.counts||{};
    text('shopBacklogSummary',(counts.pending||0)+' pending at the shop · '+(counts.awaiting_review||0)+' awaiting review · '+(counts.mailforge_queued||0)+' queued/sending · '+(counts.sent||0)+' accepted · '+(counts.manual_review||0)+' need attention · '+(counts.skipped||0)+' skipped · '+(counts.cancelled||0)+' cancelled. '+(remote.counts_exact?'All retained shop events.':'Counts cover a limited Firestore sample.')+' Updated '+time(remote.sampled_at));
    $('shopBacklog').replaceChildren(...(remote.backlog||[]).map(item=>{
      const row=node('div',null,'backlog-row');row.append(node('strong','Order '+(item.order_id||item.id)),node('span',time(item.created)),node('span',item.error||'Waiting for import'));return row;
    }));
    if(!remote.backlog?.length)$('shopBacklog').append(node('p','No pending events on this page.','ops-note'));
    $('remotePrevious').disabled=remoteOffset===0;$('remoteNext').disabled=!remote.has_more;text('remotePage','Backlog page '+(Math.floor(remoteOffset/50)+1));
  }
  function renderShop(data){
    shop=data;
    const counts=data.counts||{},connection=data.connection||{};
    notice('shopNotice',!connection.configured?'Storefront bridge is not configured on this Pi. Follow the dashboard update guide.':connection.error||(!connection.connected?'Waiting for a fresh authenticated shop connection.':'Connected to the shop · last successful poll '+time(connection.last_success)),!connection.connected);
    text('shopConnectionBadge',connection.connected?'Connected':connection.configured?'Unavailable':'Not configured');
    metrics('shopMetrics',[
      ['Awaiting review',counts.held||0,'Held on the Pi · ready to inspect'],
      ['Unsent / in progress',(counts.queued||0)+(counts.sending||0),'Queued '+(counts.queued||0)+' · sending '+(counts.sending||0)],
      ['Accepted by Gmail',counts.sent||0,data.sent_24h+' in the last 24 hours'],
      ['Needs attention',(counts.failed||0)+(counts.uncertain||0),'Failed '+(counts.failed||0)+' · uncertain '+(counts.uncertain||0),'metric-alert']
    ]);
    rows('shopConnection',[['Shop API',connection.url||'Not configured'],['Sender',connection.sender||'Not configured'],['Gmail connection',connection.sender_connected?'Connected credential':'Sender unavailable'],['Shop email switch',connection.remote_enabled===null?'Unknown':connection.remote_enabled?'Enabled':'Disabled'],['Last poll attempt',time(connection.last_attempt)],['Last successful poll',time(connection.last_success)],['Last result acknowledged',time(connection.last_ack)],['Poll response time',connection.latency_ms==null?'Unknown':connection.latency_ms+' ms'],['Last connection error',connection.error||'None reported'],['Outbox status',connection.remote_error||time(connection.remote_at)],['Older bridge history',connection.history_reconciled?'Reconciled':'Reconciliation pending']]);
    rows('shopSending',[['New storefront messages',data.automatic?'Automatic queue':'Hold for review'],['Automatic queue worker',data.paused?'Paused':'Enabled'],['Daily capacity',data.quota.remaining+' available / '+data.quota.limit],['Capacity used or reserved',data.quota.used+' · rolling 24h across this sender'],['Retained storefront messages',data.total],['Cancelled',counts.cancelled||0]]);
    text('shopMode',data.automatic?'Switch to review mode':'Automatically queue new emails');
    text('shopPause',data.paused?'Enable automatic queue sending':'Pause automatic queue sending');
    $('shopSync').disabled=!connection.configured;$('shopMode').disabled=false;$('shopPause').disabled=false;
    $('shopMessages').replaceChildren(...data.jobs.map(item=>{
      const row=node('article',null,'shop-message');
      const main=node('div',null,'shop-message-copy');main.append(node('strong',item.subject),node('span',item.recipient),node('small','Order '+(item.order_id||'—')+' · '+time(item.created||item.due)));
      const state=node('span',statusNames[item.status]||item.status,'mail-status status-'+item.status);
      const review=button('Review',()=>act(()=>openReview(item.id)));review.setAttribute('aria-label','Review '+item.subject+' to '+item.recipient);
      row.append(main,state,review);if(item.error)row.append(node('p',item.error,'shop-row-error'));return row;
    }));
    if(!data.jobs.length)$('shopMessages').append(node('p','No storefront emails match this filter.','jobs-empty'));
    text('shopResultCount',data.matching+' matching messages');text('shopPage',data.matching?`${offset+1}–${offset+data.jobs.length} of ${data.matching}`:'0 messages');
    $('shopPrevious').disabled=offset===0;$('shopNext').disabled=!data.has_more;
    if(remoteOffset===0&&connection.remote)renderRemote(connection.remote);
    else if(connection.remote_error)text('shopBacklogSummary',connection.remote_error);
  }
  async function refresh(){
    if(busy||!isSignedIn()||!['system','storefront'].includes(view))return;
    const current=generation,requested=view;busy=true;
    try{
      const data=await api(view==='system'?'system':'storefront?'+new URLSearchParams({status:$('shopStatus').value,q:$('shopSearch').value,offset:String(offset)}));
      if(current!==generation||requested!==view)return;
      requested==='system'?renderSystem(data):renderShop(data);
    }catch(error){
      if(current!==generation||requested!==view)return;
      const message=error.status===404?'Install the latest dashboard update on your Pi.':error.message;
      notice(requested==='system'?'systemNotice':'shopNotice',message+' Previously loaded values may be stale.',true);
      if(requested==='storefront'){shop=null;text('shopConnectionBadge','Unavailable');for(const id of controls)$(id).disabled=true;}
    }finally{if(current===generation)busy=false;}
  }
  async function refreshRemote(){
    if(remoteBusy)return;remoteBusy=true;const current=generation;
    try{const data=await api('storefront/remote?offset='+remoteOffset);if(current===generation)renderRemote(data);}
    catch(error){if(current===generation){text('shopBacklogSummary',error.message+' Previous backlog values may be stale.');$('remoteNext').disabled=true;}}
    finally{if(current===generation)remoteBusy=false;}
  }
  async function openReview(id){
    const current=generation;
    const message=await api('storefront/jobs/'+encodeURIComponent(id));if(current!==generation)return;
    job=message;text('reviewSubject',message.subject);
    rows('reviewMetadata',[['Recipient',message.recipient],['Order',message.order_id||'—'],['Status',statusNames[message.status]],['Created',time(message.created||message.due)],['Finished',time(message.finished)],['Gmail message ID',message.provider_id||'Not accepted yet']]);
    $('reviewError').hidden=!message.error;text('reviewError',message.error||'');
    $('reviewHtml').srcdoc=safePreview(message.html||'<p>This email has a plain-text body only.</p>');$('reviewText').textContent=message.body;
    $('reviewHtml').hidden=false;$('reviewText').hidden=true;$('reviewActions').replaceChildren();
    if(!['sent','sending'].includes(message.status))$('reviewActions').append(button(message.status==='uncertain'?'Check Sent and retry':'Send this email',()=>act(()=>messageAction('send')),'button button-primary'));
    if(['held','queued'].includes(message.status)){
      if(message.status==='queued')$('reviewActions').append(button('Hold for review',()=>act(()=>messageAction('hold'))));
      $('reviewActions').append(button('Cancel this email',()=>act(()=>messageAction('cancel'))));
    }
    if(!$('mailReview').open)$('mailReview').showModal();
  }
  async function messageAction(action){
    if(!job)return;const current=generation,id=job.id;
    const uncertain=job.status==='uncertain';
    const prompt=action==='send'?(uncertain?'Have you checked Gmail Sent and confirmed this email was not sent? Retrying could duplicate a message already accepted by Gmail.\n\n':'')+'Send only this email to '+job.recipient+' now? It can send while automatic sending is paused.':action==='cancel'?'Cancel this waiting email?':'Hold this email for review?';
    if(!confirm(prompt))return;
    for(const item of $('reviewActions').querySelectorAll('button'))item.disabled=true;
    try{
      await api('storefront/jobs/'+encodeURIComponent(id)+'/'+action,'POST',{checked_sent_folder:action==='send'&&uncertain});
      if(current!==generation)return;$('mailReview').close();job=null;toast(action==='send'?'Selected email released to the Gmail worker.':'Email '+(action==='hold'?'held for review.':'cancelled.'));await refresh();
    }finally{if(current===generation)for(const item of $('reviewActions').querySelectorAll('button'))item.disabled=false;}
  }
  $('systemRefresh').onclick=()=>refresh();$('shopRefresh').onclick=()=>refresh();
  $('shopSync').onclick=()=>act(async()=>{const current=generation;$('shopSync').disabled=true;try{const result=await api('storefront/sync','POST',{});if(current!==generation)return;toast(result.busy?'Shop sync is already running.':'Shop queue synchronized.');await refresh();}finally{if(current===generation)$('shopSync').disabled=!shop?.connection.configured;}});
  $('shopMode').onclick=()=>act(async()=>{if(!shop)return;const automatic=!shop.automatic;if(!confirm(automatic?'Automatically queue future storefront emails? They send when the automatic queue worker is enabled. Existing held emails stay held.':'Hold future storefront emails for review? Existing queued emails keep their current status.'))return;await api('storefront/mode','POST',{automatic});await refresh();});
  $('shopPause').onclick=()=>act(async()=>{if(!shop)return;const resume=shop.paused;if(!confirm(resume?'Enable sending for all due queued messages, including manually composed emails? Held emails stay held.':'Pause automatic sending? A message in progress or explicitly released with Send this email may still send.'))return;await api('pause/'+String(!resume),'POST');await refresh();});
  $('shopFilters').onsubmit=event=>{event.preventDefault();generation++;busy=false;remoteBusy=false;offset=0;refresh();};
  $('shopPrevious').onclick=()=>{if(busy)return;offset=Math.max(0,offset-50);refresh();};$('shopNext').onclick=()=>{if(busy)return;offset+=50;refresh();};
  $('shopBacklogRefresh').onclick=()=>refreshRemote();$('remotePrevious').onclick=()=>{if(remoteBusy)return;remoteOffset=Math.max(0,remoteOffset-50);refreshRemote();};$('remoteNext').onclick=()=>{if(remoteBusy)return;remoteOffset+=50;refreshRemote();};
  $('reviewClose').onclick=()=>$('mailReview').close();
  $('mailReview').addEventListener('close',()=>{job=null;$('reviewHtml').srcdoc='';});
  $('reviewHtmlTab').onclick=()=>{$('reviewHtml').hidden=false;$('reviewText').hidden=true;};
  $('reviewTextTab').onclick=()=>{$('reviewHtml').hidden=true;$('reviewText').hidden=false;};
  setInterval(()=>{if(!document.hidden)refresh();},10000);
  return {clear,unavailable,refresh,setView(name){if(view!==name){generation++;busy=false;remoteBusy=false;}view=name;refresh();},renderSystem,renderShop};
}
