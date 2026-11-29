import {assertTaskAttachmentBudget, MAX_TASK_ATTACHMENTS, taskAttachmentBase64Bytes,
  type ProjectRecord, type ProjectStatus, type ProjectTask, type ProjectTaskAttachment, type ProjectTaskPriority} from '../projects';

type Row=Record<string,unknown>;
const object=(value:unknown):value is Row=>!!value&&typeof value==='object'&&!Array.isArray(value);
const id=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
const money=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
const date=(value:unknown):value is string=>{
  if(typeof value!=='string')return false;
  if(!value)return true;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=new Date(value+'T00:00:00.000Z');
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
};
const projectStatuses=new Map<unknown,ProjectStatus>([['planned','مخطط'],['active','جارٍ'],['completed','مكتمل'],['cancelled','متوقف']]);
const taskPriorities=new Map<unknown,ProjectTaskPriority>([['low','عادي'],['medium','مهم'],['high','عاجل']]);
const taskStates=new Set(['todo','doing','done']);
const recurrence=new Set(['weekly','monthly','yearly']);
const mime=/^[\w.+-]+\/[\w.+-]+$/;

/** Convert the November project/task schema without creating labor, spending, or new recurring tasks. */
export function migrateHistoricalProjects(rawProjects:Row[],rawTasks:Row[],reviewMessage:string){
  const fail=():never=>{throw new Error(reviewMessage);};
  const projects=new Map<number,ProjectRecord>();
  const taskIds=new Set<number>();
  const fileIds=new Set<string>();
  const portable:{id:string;base64:string}[]=[];
  let unlinked:ProjectRecord|undefined,bytes=0;
  for(const row of rawProjects){
    const {id:projectId,name,customerName,budget,spent,status,startDate,dueDate,notes,...legacy}=row;
    const mapped=projectStatuses.get(status);
    if(!id(projectId)||projects.has(projectId)||!mapped||typeof name!=='string'||!name.trim()||
       typeof customerName!=='string'||!money(budget)||!money(spent)||!date(startDate)||!date(dueDate)||
       (startDate&&dueDate&&dueDate<startDate)||typeof notes!=='string'||
       Object.keys(legacy).some(key=>['targetDate','tasks','timeEntries','historicalDetails'].includes(key)))return fail();
    projects.set(projectId,{id:projectId,name,customerName,budget,status:mapped,targetDate:dueDate||undefined,tasks:[],timeEntries:[],
      historicalDetails:{...legacy,status,startDate,notes,recordedSpent:spent}});
  }
  for(const row of rawTasks){
    const {id:taskId,projectId,title,assignee,priority,dueDate,durationHours,status,recurrence:repeat,recurrenceEndDate,attachments,...legacy}=row;
    const mapped=taskPriorities.get(priority);
    if(!id(taskId)||taskIds.has(taskId)||!mapped||typeof title!=='string'||!title.trim()||
       typeof assignee!=='string'||!date(dueDate)||!money(durationHours)||typeof status!=='string'||!taskStates.has(status)||
       (repeat!==undefined&&(typeof repeat!=='string'||!recurrence.has(repeat)||!dueDate))||
       (recurrenceEndDate!==undefined&&(!date(recurrenceEndDate)||(recurrenceEndDate&&dueDate&&recurrenceEndDate<dueDate)))||
       (attachments!==undefined&&(!Array.isArray(attachments)||attachments.length>MAX_TASK_ATTACHMENTS))||
       Object.keys(legacy).some(key=>['done','historicalDetails'].includes(key)))return fail();
    taskIds.add(taskId);
    let project:ProjectRecord|undefined;
    if(projectId===undefined){
      if(!unlinked){
        let key=Number.MAX_SAFE_INTEGER;
        while(projects.has(key))key--;
        unlinked={id:key,name:'مهام قديمة بلا مشروع',customerName:'',budget:0,status:'مخطط',tasks:[],timeEntries:[],
          historicalDetails:{unlinkedTasks:true}};
      }
      project=unlinked;
    }else if(id(projectId))project=projects.get(projectId);
    if(!project)return fail();
    const files:ProjectTaskAttachment[]=[];
    const historicalFileDetails:Row[]=[];
    for(const attachment of (attachments??[]) as unknown[]){
      if(!object(attachment))return fail();
      const {id:fileId,name,mimeType,dataUri,createdAt,...fileDetails}=attachment;
      if(typeof fileId!=='string'||(!fileId.trim()||fileId.trim()!==fileId)||fileId.length>120||fileIds.has(fileId)||
         typeof name!=='string'||!name.trim()||name.length>180||typeof mimeType!=='string'||mimeType.length>120||
         !mime.test(mimeType)||typeof dataUri!=='string'||typeof createdAt!=='string')return fail();
      const prefix='data:'+mimeType+';base64,';
      if(!dataUri.startsWith(prefix))return fail();
      const base64=dataUri.slice(prefix.length),size=taskAttachmentBase64Bytes(base64);
      if(size===undefined)return fail();
      bytes+=size;
      assertTaskAttachmentBudget(bytes);
      fileIds.add(fileId);
      // A storage preparation step replaces the placeholder before this project can be committed.
      files.push({id:fileId,name,mimeType,size,uri:`file:///hamza-pending-legacy-attachment-${portable.length+1}`});
      portable.push({id:fileId,base64});
      historicalFileDetails.push({...fileDetails,id:fileId,name,mimeType,createdAt});
    }
    const task:ProjectTask={id:taskId,title,assignee:assignee||undefined,dueDate:dueDate||undefined,priority:mapped,done:status==='done',
      ...(files.length?{attachments:files}:{}),
      historicalDetails:{...legacy,projectId,status,durationHours,recurrence:repeat,recurrenceEndDate,attachments:historicalFileDetails}};
    project.tasks.push(task);
  }
  return {projects:[...projects.values(),...(unlinked?[unlinked]:[])],...(portable.length?{taskAttachmentFiles:portable}:{})};
}
