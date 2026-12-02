const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const code=fs.readFileSync(require.resolve('../.test-build/storage.js'),'utf8');
const key='hamza_app_data_v03';
const modern='hamza_app_snapshot_v2';
const nativePath='file:///documents/';
const check=value=>{
  let hash=2166136261;
  for(let index=0;index<value.length;index++)hash=Math.imul(hash^value.charCodeAt(index),16777619)>>>0;
  return hash.toString(16).padStart(8,'0');
};
function oldChunks(value){
  const body=JSON.stringify(value);
  const rows=[];
  for(let index=0;index<body.length;index+=180000)rows.push(body.slice(index,index+180000));
  const pointer={__hamzaStorage:'chunks-v1',slot:'b',count:rows.length,length:body.length,checksum:check(body)};
  return Object.fromEntries([[key,JSON.stringify(pointer)],...rows.map((row,i)=>[key+':chunks:b:'+i,row])]);
}
function fixture(initial={}){
  const storage=new Map(Object.entries(initial)),files=new Map();
  const flags={};
  const fsMock={
    documentDirectory:nativePath,EncodingType:{UTF8:'utf8',Base64:'base64'},
    makeDirectoryAsync:async()=>{},
    getInfoAsync:async uri=>files.has(uri)?{exists:true,isDirectory:false,size:Buffer.isBuffer(files.get(uri))?files.get(uri).length:Buffer.byteLength(files.get(uri),'utf8')}:{exists:false},
    readAsStringAsync:async (uri,options)=>Buffer.isBuffer(files.get(uri))?files.get(uri).toString(options?.encoding||'utf8'):files.get(uri),
    writeAsStringAsync:async (uri,value,options)=>{
      if(flags.failFile)throw Error('no disk space');
      if(options?.encoding==='base64'){
        const bytes=Buffer.from(value,'base64');
        if(flags.corruptAttachment)bytes[0]^=255;
        files.set(uri,bytes);
      }else files.set(uri,flags.badWrite?'wrong':value);
    },
    deleteAsync:async uri=>{if(flags.failUnlink)throw Error('unlink failed');files.delete(uri);},
  };
  const asMock={
    getItem:async id=>{if(flags.failRead)throw Error('read failed');return storage.get(id)??null;},
    setItem:async (id,value)=>{if(flags.failCommit)throw Error('commit failed');storage.set(id,value);},
  };
  function restart(){
    const exports={};
    vm.runInNewContext(code,{exports,require:name=>name==='expo-file-system/legacy'?fsMock:name==='./domain/historical-snapshot'?require('../.test-build/domain/historical-snapshot.js'):name==='./projects'?require('../.test-build/projects.js'):{default:asMock}});
    return exports;
  }
  return {storage,files,flags,restart,api:restart()};
}
const json=(data)=>JSON.stringify({schemaVersion:1,app:'HamZa',exportedAt:'2026-11-10T00:00:00Z',data});
const read=(api)=>api.readAppData({products:[]});

for(const [label,value] of [['broken JSON','{'],['array','[]'],['null','null'],['pointer',{__hamzaStorage:'unknown'}],['newer schema',{schemaVersion:2,products:[]}],['not business data',{foo:123}]]){
  test('fails closed and preserves source: '+label,async()=>{
    const raw=typeof value==='string'?value:JSON.stringify(value);
    const {api,storage,files}=fixture({[key]:raw});
    await assert.rejects(read(api));
    await assert.rejects(api.writeAppData({products:[]}));
    await assert.rejects(api.createBackup({products:[]}));
    assert.equal(storage.get(key),raw);
    assert.equal(storage.has(modern),false);
    assert.equal(files.size,0);
  });
}
test('first launch can save; nonempty plain legacy store is never rewritten in place',async()=>{
  const fresh=fixture();
  assert.equal((await read(fresh.api)).products.length,0);
  await fresh.api.writeAppData({products:[{id:1}]});
  assert.equal((await read(fresh.restart())).products[0].id,1);
  const raw='{"products":[{"id":2}]}';
  const legacy=fixture({[key]:raw});
  const d=await read(legacy.api);
  assert.equal(d.products[0].id,2);
  assert.equal(d.schemaVersion,1);
  await legacy.api.writeAppData({products:[{id:2,name:'فرنسي Français 😊'}]});
  assert.equal(legacy.storage.get(key),raw);
  assert.equal((await read(legacy.restart())).products[0].name,'فرنسي Français 😊');
});

test('old Nov 10 chunk format and external JSON keep Arabic/French, photo galleries and unrecognized records',async()=>{
  const old={schemaVersion:1,products:[{id:1,name:'Électricité الضو',photoData:'data:image/png;base64,'+'A'.repeat(370000)}],
    suppliers:[{id:2,name:'وشركة'}],expenseCategories:[{id:7,title:'قديمة'}]};
  const orig=oldChunks(old);
  const f=fixture(orig);
  const loaded=await read(f.api);
  assert.equal(loaded.products[0].photoData,old.products[0].photoData);
  assert.equal(loaded.expenseCategories[0].id,7);
  await f.api.writeAppData({products:loaded.products,language:'FR'});
  assert.equal((await read(f.restart())).expenseCategories[0].title,old.expenseCategories[0].title);
  for(const [k,v] of Object.entries(orig))assert.equal(f.storage.get(k),v);
  const fresh=fixture();
  const restored=await fresh.api.restoreBackup(json(old));
  assert.equal(restored.products[0].name,old.products[0].name);
  assert.equal((await read(fresh.restart())).products[0].photoData,old.products[0].photoData);
  assert.equal(JSON.parse(await f.api.createBackup({products:loaded.products})).data.expenseCategories.length,1);
});

test('missing or damaged earlier chunks do not fall through to empty or overwrite the pointer',async()=>{
  const data=oldChunks({products:[{id:1,photoData:'X'.repeat(180100)}]});
  for(const corrupt of [partial=>delete partial[key+':chunks:b:1'],partial=>{const k=key+':chunks:b:0';partial[k]='X'+partial[k].slice(1);}]) {
    const copy={...data};
    corrupt(copy);
    const f=fixture(copy);
    await assert.rejects(read(f.api));
    await assert.rejects(f.api.writeAppData({products:[]}));
    assert.equal(f.storage.get(key),data[key]);
    assert.equal(f.storage.has(modern),false);
  }
});

test('serialized writes and interrupted restore preserve the last committed readable file',async()=>{
  const f=fixture();
  await read(f.api);
  await Promise.all([f.api.writeAppData({products:[{id:1}]}),f.api.writeAppData({products:[{id:2}]} )]);
  const committed=f.storage.get(modern);
  for(const flag of ['failFile','badWrite','failCommit']){
    f.flags[flag]=true;
    await assert.rejects(f.api.restoreBackup(json({products:[{id:8}]})));
    assert.equal(f.storage.get(modern),committed);
    assert.equal((await read(f.restart())).products[0].id,2);
    f.flags[flag]=false;
  }
  await f.api.restoreBackup(json({products:[{id:8}]}));
  assert.equal((await read(f.restart())).products[0].id,8);
});

test('damaged active copy is not silently replaced or downgraded, explicit valid restore recovers',async()=>{
  const f=fixture({[key]:'{"products":[{"id":1}]}'});
  await read(f.api);
  await f.api.writeAppData({products:[{id:2}]});
  const p=JSON.parse(f.storage.get(modern));
  const uri=nativePath+'hamza-snapshot-v2-'+p.slot+'.json';
  f.files.delete(uri);
  const api=f.restart();
  await assert.rejects(read(api));
  await assert.rejects(api.writeAppData({products:[]}));
  await assert.rejects(api.restoreBackup(json({other:[]})));
  await api.restoreBackup(json({products:[{id:9}]}));
  assert.equal((await read(f.restart())).products[0].id,9);
  assert.equal(JSON.parse(f.storage.get(key)).products[0].id,1);
});

test('protects malformed imports and preserves attachment links via prepared transaction',async()=>{
  const f=fixture();
  await read(f.api);
  const parkedPosSales=[{id:'parked-1',title:'Sale',cart:{lines:[{productId:'1',quantity:2}]}}];
  await f.api.writeAppData({products:[],parkedPosSales});
  for(const d of [{products:[null]},{products:'oops'},{__hamzaStorage:'chunks-v1',products:[]}]){
    await assert.rejects(f.api.restoreBackup(json(d)));
  }
  assert.equal((await read(f.restart())).parkedPosSales[0].title,'Sale');
  const projects=[{id:1,tasks:[{id:2,title:'Photo',attachments:[{id:'p',name:'photo.jpg',uri:'file:///old.jpg'}]}]}];
  const d=f.api.decodeHamzaBackup(json({products:[],projects,taskAttachmentFiles:[{id:'p',base64:'AAECAw=='}]}));
  const {taskAttachmentFiles:_,...metadata}=d;
  projects[0].tasks[0].attachments[0].uri='file:///new.jpg';
  await f.api.restoreAppData({...metadata,projects});
  const actual=await read(f.restart());
  assert.equal(actual.projects[0].tasks[0].attachments[0].uri,'file:///new.jpg');
  assert.equal(actual.taskAttachmentFiles,undefined);
});


test('unreconciled historical finance fails closed but can be exported unchanged',async()=>{
  const initial=oldChunks({products:[],inventoryMovements:[],bankMovements:[{id:'opening',kind:'opening',amountCentimes:1000}]});
  const f=fixture(initial);
  await assert.rejects(read(f.api));
  await assert.rejects(f.api.writeAppData({products:[]}));
  assert.equal(JSON.parse(await f.api.exportOriginalBackup()).data.bankMovements[0].amountCentimes,1000);
  assert.equal(f.storage.get(key),initial[key]);
  assert.equal(f.storage.has(modern),false);
});


test('original chunked cash history and modern export reopen with the same centime balance',async()=>{
  const old={products:[],inventoryMovements:[],cashMovements:[{id:'opening',kind:'opening',amountCentimes:1000,description:'Ouverture',date:'2026-02-01'}]};
  const f=fixture(oldChunks(old));
  const d=await read(f.api);
  await f.api.writeAppData({products:[],cashAccount:d.cashAccount});
  const cash=await read(f.restart());
  assert.equal(cash.cashAccount.historicalJournal.entries[0].amountCentimes,1000);
  const exported=await f.api.createBackup({products:[],cashAccount:cash.cashAccount});
  const fresh=fixture();
  const restored=await fresh.api.restoreBackup(exported);
  assert.equal(restored.cashAccount.historicalJournal.entries[0].amountCentimes,1000);
});

test('old bank journal survives a native snapshot round trip and a portable restore',async()=>{
  const original={
    products:[],inventoryMovements:[],
    bankAccounts:[{id:'primary',name:'CIH',currency:'MAD'}],
    bankMovements:[
      {id:'initial',accountId:'primary',kind:'opening',amountCentimes:1000,description:'Ouverture',date:'2026-02-01T00:00:00Z'},
      {id:'withdraw',accountId:'primary',kind:'withdrawal',amountCentimes:123,description:'Retrait',date:'2026-02-02T00:00:00Z'},
    ],
  };
  const f=fixture(oldChunks(original));
  const d=await read(f.api);
  const state={products:[],stockMovements:d.stockMovements,bankAccounts:d.bankAccounts};
  await f.api.writeAppData(state);
  const reopened=await read(f.restart());
  assert.equal(JSON.stringify(reopened.bankAccounts[0].historicalJournal.entries),JSON.stringify(original.bankMovements));
  const exported=await f.api.createBackup(state);
  const fresh=fixture();
  await fresh.api.restoreBackup(exported);
  assert.equal(JSON.stringify((await read(fresh.restart())).bankAccounts),JSON.stringify(reopened.bankAccounts));
  const altered=JSON.parse(exported);
  altered.data.bankAccounts[0].openingBalanceCentimes=1;
  await assert.rejects(fresh.api.restoreBackup(JSON.stringify(altered)));
  assert.equal(JSON.stringify((await read(fresh.restart())).bankAccounts),JSON.stringify(reopened.bankAccounts));
});

test('snapshot and exported backup preserve explicit discount on new records and absence on older ones',async()=>{
  const f=fixture();
  const quotes=[{id:1,total:61.88,discountCentimes:500},{id:2,total:61.88}];
  const documents=[{id:3,total:61.88,discountCentimes:500}];
  await f.api.writeAppData({quotes,documents,products:[]});
  const reopened=await read(f.restart());
  const backup=await f.api.createBackup({quotes,documents,products:[]});
  const restored=await fixture().api.restoreBackup(backup);
  for(const data of [reopened,restored]){
    assert.equal(data.quotes[0].discountCentimes,500);
    assert.equal(data.quotes[0].total,61.88);
    assert.equal(Object.hasOwn(data.quotes[1],'discountCentimes'),false);
    assert.equal(data.documents[0].discountCentimes,500);
  }
});

test('a supported 40 MiB snapshot plus six 4.5 MiB files fits a portable backup over 64 MiB',async()=>{
  const f=fixture();
  const legacyRecord='x'.repeat(40*1024*1024);
  const binary=Buffer.alloc(4.5*1024*1024,19).toString('base64');
  const taskAttachmentFiles=Array.from({length:6},(_,i)=>({id:'fixture-'+i,base64:binary}));
  const attachments=taskAttachmentFiles.map((row,i)=>({
    id:row.id,name:'fixture-'+i+'.bin',uri:'file:///previous-install/fixture-'+i+'.bin',size:4.5*1024*1024
  }));
  const projects=[{id:100,name:'Fixture',customerName:'',budget:0,status:'مخطط',timeEntries:[],
    tasks:[{id:200,title:'Files',done:false,attachments}]}];
  const data={products:[{id:1,name:'Fixture'}],customerArchive:legacyRecord,projects,taskAttachmentFiles};
  const json=await f.api.createBackup(data);
  assert.ok(Buffer.byteLength(json)>f.api.MAX_SNAPSHOT_BYTES);
  assert.ok(Buffer.byteLength(json)<f.api.MAX_BACKUP_BYTES);
  const decoded=f.api.decodeHamzaBackup(json);
  assert.equal(decoded.taskAttachmentFiles.length,6);
  assert.equal(decoded.taskAttachmentFiles[5].base64,binary);
  assert.equal(decoded.customerArchive.length,legacyRecord.length);
  // Orphaned payloads fail closed; linked payloads stage outside the 64 MiB live JSON budget.
  await assert.rejects(f.api.restoreAppData({...decoded,projects:[]}),/مرفقات/);
  const restored=await f.api.restoreAppData(decoded);
  assert.equal(restored.taskAttachmentFiles,undefined);
  assert.equal(restored.projects[0].tasks[0].attachments.length,6);
  for(const file of restored.projects[0].tasks[0].attachments){
    assert.ok(file.uri.startsWith(nativePath+'task-attachments/'));
    assert.equal(f.files.get(file.uri).toString('base64'),binary);
  }
  assert.equal((await read(f.restart())).customerArchive.length,legacyRecord.length);
});

const taskPdf=nativePath+'task-attachments/task-1-1-42.pdf';
const littlePdf='%PDF-test';
function taskSnapshot(linked=true,keepTask=true){
  return {products:[],projects:[{id:1,tasks:keepTask?[{
    id:1,title:'Task with fixture PDF',...(linked?{attachments:[{id:'file-1',name:'fixture.pdf',uri:taskPdf,size:littlePdf.length}]}:{}),
  }]:[]}]};
}

for(const [label,removeTask] of [['remove attachment',false],['delete whole task',true]])test(label+' unlinks only after a verified durable commit',async()=>{
  const f=fixture();
  f.files.set(taskPdf,littlePdf);
  const old=taskSnapshot();
  await f.api.writeAppData(old);
  const next=taskSnapshot(false,!removeTask);
  for(const flag of ['failFile','badWrite','failCommit']){
    f.flags[flag]=true;
    await assert.rejects(f.api.writeAppData(next,[taskPdf]));
    f.flags[flag]=false;
    const reopened=await read(f.restart());
    assert.equal(reopened.projects[0].tasks[0].attachments[0].uri,taskPdf);
    assert.equal(f.files.get(taskPdf),littlePdf);
    const originalFile={id:'file-1',base64:Buffer.from(f.files.get(taskPdf)).toString('base64')};
    const json=await f.api.createBackup({...reopened,taskAttachmentFiles:[originalFile]});
    assert.equal(f.api.decodeHamzaBackup(json).taskAttachmentFiles[0].base64,originalFile.base64);
  }
  assert.equal((await f.api.writeAppData(next,[taskPdf]))[0],taskPdf);
  const updated=await read(f.restart());
  assert.equal(updated.projects[0].tasks.length,removeTask?0:1);
  assert.equal(updated.projects[0].tasks[0]?.attachments,undefined);
  assert.equal(f.files.has(taskPdf),false);
});

test('shared references and files outside the owned attachment path are retained',async()=>{
  const f=fixture();
  const outside=nativePath+'not-a-task.pdf';
  f.files.set(outside,'safe file');
  f.files.set(taskPdf,littlePdf);
  const data=taskSnapshot();
  data.projects[0].tasks.push({...data.projects[0].tasks[0],id:2});
  await f.api.writeAppData(data);
  data.projects[0].tasks.shift();
  const removed=await f.api.writeAppData(data,[taskPdf,outside,nativePath+'task-attachments/../not-a-task.pdf']);
  assert.equal(removed.length,0);
  assert.equal(f.files.get(taskPdf),littlePdf);
  assert.equal(f.files.get(outside),'safe file');
});

test('failure during unlink leaves a harmless orphan and can retry on a queued write',async()=>{
  const f=fixture();
  f.files.set(taskPdf,littlePdf);
  await f.api.writeAppData(taskSnapshot());
  f.flags.failUnlink=true;
  assert.equal((await f.api.writeAppData(taskSnapshot(false),[taskPdf])).length,0);
  assert.equal((await read(f.restart())).projects[0].tasks[0].attachments,undefined);
  assert.ok(f.files.has(taskPdf));
  f.flags.failUnlink=false;
  assert.equal((await f.api.writeAppData(taskSnapshot(false),[taskPdf]))[0],taskPdf);
  assert.equal(f.files.has(taskPdf),false);
});

const projectLegacyFile=Buffer.from('%PDF-1.4\n% archival bytes\n\u0000\u00fe', 'utf8');
const projectLegacySecondFile=Buffer.from([0x00,0x7f,0x80,0xff]);
function projectLegacySample(){
  return {
    language:'FR',products:[],inventoryMovements:[],cashMovements:[],
    customers:[{id:22,name:'Atelier fictif'}],
    projects:[{id:42,name:'Câblage اختبار',customerName:'Atelier fictif',budget:700,spent:97.15,status:'active',
      startDate:'2026-11-01',dueDate:'2026-11-30',notes:'Projet historique فقط'}],
    workTasks:[
      {id:43,projectId:42,title:'Préparer le chantier',assignee:'Chef fictif',priority:'high',dueDate:'2026-11-15',
        durationHours:2.25,status:'doing',recurrence:'monthly',recurrenceEndDate:'2027-01-15',attachments:[
          {id:'archived-test-pdf',name:'plan.pdf',mimeType:'application/pdf',dataUri:'data:application/pdf;base64,'+projectLegacyFile.toString('base64'),createdAt:'2026-11-10T10:00:00.000Z'},
          {id:'archived-test-binary',name:'fixture.bin',mimeType:'application/octet-stream',dataUri:'data:application/octet-stream;base64,'+projectLegacySecondFile.toString('base64'),createdAt:'2026-11-10T10:10:00.000Z'}
        ]},
      {id:44,title:'Tâche sans projet',assignee:'',priority:'low',dueDate:'',durationHours:0,status:'done',attachments:[]}
    ],
  };
}
function checkProjectMigration(actual,files){
  const p=actual.projects.find(row=>row.id===42);
  assert.equal(p.name,'Câblage اختبار');assert.equal(p.customerName,'Atelier fictif');
  assert.equal(p.status,'جارٍ');assert.equal(p.targetDate,'2026-11-30');assert.equal(p.budget,700);
  assert.equal(p.historicalDetails.startDate,'2026-11-01');
  assert.equal(p.historicalDetails.recordedSpent,97.15);
  assert.equal(p.historicalDetails.notes,'Projet historique فقط');
  assert.equal(p.timeEntries.length,0);
  const t=p.tasks[0];
  assert.equal(t.id,43);assert.equal(t.assignee,'Chef fictif');assert.equal(t.priority,'عاجل');
  assert.equal(t.dueDate,'2026-11-15');assert.equal(t.done,false);
  assert.equal(t.historicalDetails.status,'doing');assert.equal(t.historicalDetails.durationHours,2.25);
  assert.equal(t.historicalDetails.recurrence,'monthly');
  assert.equal(t.historicalDetails.recurrenceEndDate,'2027-01-15');
  assert.equal(t.historicalDetails.attachments[0].createdAt,'2026-11-10T10:00:00.000Z');
  assert.equal(t.historicalDetails.attachments[0].dataUri,undefined);
  assert.equal(t.attachments.length,2);assert.notEqual(t.attachments[0].uri,t.attachments[1].uri);
  assert.equal(t.attachments[0].id,'archived-test-pdf');
  assert.equal(t.attachments[0].size,projectLegacyFile.length);
  assert.deepEqual(files.get(t.attachments[0].uri),projectLegacyFile);
  assert.deepEqual(files.get(t.attachments[1].uri),projectLegacySecondFile);
  assert.equal(actual.projects.find(row=>row.historicalDetails?.unlinkedTasks).tasks[0].id,44);
  assert.equal(actual.projects.find(row=>row.historicalDetails?.unlinkedTasks).tasks[0].done,true);
  assert.equal(actual.taskAttachmentFiles,undefined);
  assert.equal(actual.workTasks,undefined);
}
test('old project and standalone task migrate from chunks and JSON without modifying the old snapshot or duplicating files',async()=>{
  const original=projectLegacySample(),chunks=oldChunks(original),native=fixture(chunks);
  const first=await read(native.api);checkProjectMigration(first,native.files);
  const oldExport=JSON.parse(await native.api.exportOriginalBackup());
  assert.equal(oldExport.data.projects[0].tasks[0].id,43);
  const entries=Object.entries(chunks);for(const [id,value] of entries)assert.equal(native.storage.get(id),value);
  const reopened=await read(native.restart());checkProjectMigration(reopened,native.files);
  assert.equal(reopened.projects[0].tasks[0].attachments[0].uri,first.projects[0].tasks[0].attachments[0].uri);
  const other=fixture();
  const portable=await native.api.createBackup({
    projects:reopened.projects,taskAttachmentFiles:reopened.projects[0].tasks[0].attachments.map(file=>({id:file.id,base64:native.files.get(file.uri).toString('base64')}))
  });
  checkProjectMigration(await other.api.restoreBackup(portable),other.files);
  checkProjectMigration(await read(other.restart()),other.files);
  const oldPortable=fixture();
  checkProjectMigration(await oldPortable.api.restoreBackup(json(original)),oldPortable.files);
});
test('malformed or ambiguous old project records and staged write failures do not replace live data',async()=>{
  const f=fixture();await read(f.api);await f.api.writeAppData({products:[{id:5}]});
  const pointer=f.storage.get(modern);
  for(const alter of [
    old=>{old.workTasks[0].projectId=999;},
    old=>{old.workTasks.push(old.workTasks[0]);},
    old=>{old.workTasks[0].attachments[1].id=old.workTasks[0].attachments[0].id;},
    old=>{old.workTasks[0].attachments[0].dataUri='data:application/pdf;base64,!';},
    old=>{old.workTasks[0].dueDate='2026-02-31';},
    old=>{old.workTimeEntries=[{id:7}];},
  ]){
    const old=projectLegacySample();alter(old);
    await assert.rejects(f.api.restoreBackup(json(old)));assert.equal(f.storage.get(modern),pointer);
  }
  for(const flag of ['failFile','failCommit','corruptAttachment']){
    f.flags[flag]=true;
    await assert.rejects(f.api.restoreBackup(json(projectLegacySample())));
    assert.equal(f.storage.get(modern),pointer);f.flags[flag]=false;
    assert.equal([...f.files.keys()].filter(uri=>uri.includes('task-attachments')).length,0);
    assert.equal((await read(f.restart())).products[0].id,5);
  }
  const original=projectLegacySample(),legacy=fixture(oldChunks(original));
  legacy.flags.corruptAttachment=true;
  await assert.rejects(read(legacy.api));assert.equal(legacy.storage.has(modern),false);
  assert.equal(JSON.parse(await legacy.api.exportOriginalBackup()).data.workTasks[0].id,43);
});

test('backup compatibility rejects unsupported historical services and customer orders before any writes',async()=>{
  // Catalog, accepted quote and order draft shapes from the November 10 source.
  const item={id:5,name:'Cable',kind:'product',price:25,qty:5};
  const move={id:'opening-5',kind:'opening',productId:5,productName:'Cable',quantityDelta:5,date:'2026-11-09T12:00:00Z',warehouseId:'warehouse-default'};
  const base={products:[item],inventoryMovements:[move],cashMovements:[],bankMovements:[]};
  const line={productId:5,productName:'Cable',qty:3,unitPrice:25,trackStock:true};
  const quote={id:51,number:'DEV-1',customerName:'Client',status:'مقبول',total:75,lines:[{...line,total:75}]};
  const order={id:52,number:'CMD-1',customerName:'Client',sourceQuoteId:51,date:'2026-11-10',
    status:'draft',total:75,lines:[{...line,fulfilledQty:0}],deliveryDocumentIds:[],invoiceDocumentIds:[]};
  const draft={...base,quotes:[quote],customerOrders:[order],documents:[]};
  // Model the linked partial-delivery record shape, not proof the archived app could produce it.
  const partial={...draft,products:[{...item,qty:4}],customerOrders:[{...order,status:'partially_fulfilled',
    lines:[{...line,fulfilledQty:1}],deliveryDocumentIds:[53]}],
    documents:[{id:53,number:'BL-1',type:'delivery',customerName:'Client',total:25,date:'10/11/2026',
      status:'صادرة',sourceQuoteId:51,lines:[{...line,qty:1,total:25}]}],
    inventoryMovements:[move,{...move,id:'customer-order-delivery-53-0',kind:'delivery',
      quantityDelta:-1,date:'2026-11-10T12:00:00Z',sourceId:'53'}]};
  const service={...base,products:[item,{id:6,name:'Installation',kind:'service',qty:0,
    price:45,quotePrice:50,invoicePrice:55,costPrice:15}]};
  const f=fixture();
  await f.api.writeAppData({products:[{id:99}]});
  const original=[...f.storage],files=[...f.files];
  assert.doesNotThrow(()=>f.api.checkBackupCompatibility(json(base)));
  for(const [data,message] of [[service,/خدمات/u],[draft,/طلبات الزبناء/u],[partial,/طلبات الزبناء/u]]){
    const payload=json(data);
    assert.doesNotThrow(()=>f.api.decodeHamzaBackup(payload));
    assert.throws(()=>f.api.checkBackupCompatibility(payload),message);
    await assert.rejects(f.api.restoreBackup(payload),message);
    assert.deepEqual([...f.storage],original);
    assert.deepEqual([...f.files],files);
  }
  assert.equal((await read(f.restart())).products[0].id,99);
});

test('backup compatibility checks attachment declarations and bytes without staging files',async()=>{
  const f=fixture();
  const projects=[{id:1,name:'Site',customerName:'Client',budget:0,status:'مخطط',timeEntries:[],tasks:[{id:2,title:'Photo',done:false,attachments:[{id:'p',name:'photo.jpg',uri:'file:///old.jpg',size:4}]}]}];
  const valid={products:[],projects,taskAttachmentFiles:[{id:'p',base64:'AAECAw=='}]};
  assert.doesNotThrow(()=>f.api.checkBackupCompatibility(json(valid)));
  assert.throws(()=>f.api.checkBackupCompatibility(json({...valid,taskAttachmentFiles:[]})),/مرفقات/u);
  assert.throws(()=>f.api.checkBackupCompatibility(json({...valid,taskAttachmentFiles:[{id:'p',base64:'AAEC'}]})),/مرفقات/u);
  assert.equal(f.storage.size,0);
  assert.equal(f.files.size,0);
});

test('standalone order lineage survives a snapshot reload and backup alongside quote lineage',async()=>{
  const f=fixture();
  const line={productId:5,productName:'Cable',qty:1,unitPrice:25,total:25};
  const shared={customerName:'Client',total:25,date:'02/12/2026',lines:[line]};
  const docs=[
    {...shared,id:19,number:'CMD-0001',type:'customer_order',status:'مؤكد',sourceOrderId:19},
    {...shared,id:20,number:'FAC-0001',type:'invoice',status:'partially_paid',sourceOrderId:19,paidCentimes:1000},
    {...shared,id:21,number:'BL-0001',type:'delivery',status:'صادرة',sourceQuoteId:19},
  ];
  await f.api.writeAppData({products:[],documents:docs,quotes:[]});
  assert.deepEqual(JSON.parse(JSON.stringify((await read(f.restart())).documents)),docs);
  const restored=fixture();
  await restored.api.restoreBackup(json({products:[],documents:docs,quotes:[]}));
  assert.deepEqual(JSON.parse(JSON.stringify((await read(restored.restart())).documents)),docs);
});
