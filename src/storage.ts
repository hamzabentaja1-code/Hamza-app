import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import {adaptHistoricalSnapshot} from './domain/historical-snapshot';
import {assertTaskAttachmentBudget,normalizeProjects,taskAttachmentBase64Bytes,type ProjectRecord} from './projects';

export const HAMZA_STORAGE_KEY = 'hamza_app_data_v03';
export const HAMZA_SNAPSHOT_KEY = 'hamza_app_snapshot_v2';
export const HAMZA_SCHEMA_VERSION = 1;
export const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;
// Portable envelopes also contain base64 attachments. Live snapshots keep the original 64 MiB gate.
export const MAX_BACKUP_BYTES = 108 * 1024 * 1024;
const LEGACY_CHUNK_CHARS = 180_000;
const LEGACY_MAX_CHARS = 2_000_000;
const invalidData = 'ملف البيانات المحلي تالف ولا يمكن قراءته.';
const wrongSchema = 'نسخة البيانات غير مدعومة. احتافظ بنسخة احتياطية قبل التحديث.';
const invalidBackup = 'النسخة الاحتياطية لا تخص إصدار HamZa المدعوم.';
const oversized = 'حجم بيانات HamZa تجاوز الحد المسموح.';

export interface HamzaBackup {
  schemaVersion: number;
  exportedAt: string;
  app: 'HamZa';
  data: Record<string, unknown>;
}
type Slot = 'a' | 'b';

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (value:object,key:string) => Object.prototype.hasOwnProperty.call(value,key);
const slotValid = (slot:unknown):slot is Slot => slot === 'a' || slot === 'b';
const bounded = (value:unknown,max:number):value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max;
const checksumValid = (value:unknown):value is string => typeof value === 'string' && /^[0-9a-f]{8}$/.test(value);

/** Historical chunks-v1 uses FNV-1a over UTF-16 code units. This is corruption checking, not authentication. */
function checksum(value:string):string {
  let hash = 2166136261;
  for (let i=0;i<value.length;i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619) >>> 0;
  return hash.toString(16).padStart(8,'0');
}

function utf8Bytes(value:string):number {
  let bytes=0;
  for(let i=0;i<value.length;i++){
    const code=value.charCodeAt(i);
    if(code<0x80)bytes++;
    else if(code<0x800)bytes+=2;
    else if(code>=0xd800&&code<=0xdbff&&i+1<value.length&&value.charCodeAt(i+1)>=0xdc00&&value.charCodeAt(i+1)<=0xdfff){bytes+=4;i++;}
    else bytes+=3;
  }
  return bytes;
}

const businessArrays=['products','customers','suppliers','sales','purchases','quotes','documents','expenses','payments','stockMovements','inventoryMovements','warehouses','projects','salesReturns','supplierPayments','taskAttachmentFiles'] as const;
function assertBusinessShape(data:Record<string,unknown>,error:string,requireRecords:boolean){
  if(own(data,'__hamzaStorage') || (data.schemaVersion!==undefined&&data.schemaVersion!==HAMZA_SCHEMA_VERSION))throw new Error(error);
  const hasBusinessArrays=businessArrays.some(key=>Array.isArray(data[key]));
  if(requireRecords&&!hasBusinessArrays)throw new Error(error);
  for(const key of businessArrays){
    if(data[key]!==undefined&&(!Array.isArray(data[key])||!(data[key] as unknown[]).every(record)))throw new Error(error);
  }
}

function decodedLocal(raw:string):Record<string,unknown>{
  const data:unknown=JSON.parse(raw);
  if(!record(data))throw new Error(invalidData);
  if(data.schemaVersion!==undefined && data.schemaVersion!==HAMZA_SCHEMA_VERSION)throw new Error(wrongSchema);
  assertBusinessShape(data,invalidData,true);
  return {...data,schemaVersion:HAMZA_SCHEMA_VERSION};
}

async function readLegacy(root:string):Promise<Record<string,unknown>>{
  const manifest:unknown=JSON.parse(root);
  if(!record(manifest))throw new Error(invalidData);
  if(!own(manifest,'__hamzaStorage'))return decodedLocal(root);
  const {__hamzaStorage,slot,count,length,checksum:hash}=manifest;
  if(__hamzaStorage!=='chunks-v1'||!slotValid(slot)||!bounded(count,Math.ceil(LEGACY_MAX_CHARS/LEGACY_CHUNK_CHARS))||
     !bounded(length,LEGACY_MAX_CHARS)||Math.ceil(length/LEGACY_CHUNK_CHARS)!==count||!checksumValid(hash))throw new Error(invalidData);
  const fragments=[];
  for(let index=0;index<count;index++){
    const body=await AsyncStorage.getItem(HAMZA_STORAGE_KEY+':chunks:'+slot+':'+index);
    const expected=Math.min(LEGACY_CHUNK_CHARS,length-index*LEGACY_CHUNK_CHARS);
    if(body===null||body.length!==expected)throw new Error(invalidData);
    fragments.push(body);
  }
  const snapshot=fragments.join('');
  if(checksum(snapshot)!==hash)throw new Error(invalidData);
  return decodedLocal(snapshot);
}

type FilePointer = {format:'file-v2';slot:Slot;size:number;checksum:string};
function filePointer(raw:string):FilePointer {
  const value:unknown=JSON.parse(raw);
  if(!record(value)||value.format!=='file-v2'||!slotValid(value.slot)||!bounded(value.size,MAX_SNAPSHOT_BYTES)||!checksumValid(value.checksum))throw new Error(invalidData);
  return {format:'file-v2',slot:value.slot,size:value.size,checksum:value.checksum};
}
function snapshotUri(slot:Slot):string{
  if(!FileSystem.documentDirectory)throw new Error(invalidData);
  return FileSystem.documentDirectory+'hamza-snapshot-v2-'+slot+'.json';
}
async function readVerified(pointer:FilePointer):Promise<string>{
  const uri=snapshotUri(pointer.slot);
  const info=await FileSystem.getInfoAsync(uri);
  if(!info.exists||info.isDirectory||info.size!==pointer.size)throw new Error(invalidData);
  const value=await FileSystem.readAsStringAsync(uri,{encoding:FileSystem.EncodingType.UTF8});
  if(utf8Bytes(value)!==pointer.size||checksum(value)!==pointer.checksum)throw new Error(invalidData);
  return value;
}
let writesBlocked=false;
let lastRead:Record<string,unknown>={};
let queue:Promise<unknown>=Promise.resolve();
function queued<T>(operation:()=>Promise<T>):Promise<T>{
  const next=queue.catch(()=>undefined).then(operation);
  queue=next;
  return next;
}

async function readOriginal():Promise<Record<string,unknown>|null>{
  const pointer=await AsyncStorage.getItem(HAMZA_SNAPSHOT_KEY);
  if(pointer!==null)return decodedLocal(await readVerified(filePointer(pointer)));
  const legacy=await AsyncStorage.getItem(HAMZA_STORAGE_KEY);
  return legacy===null?null:readLegacy(legacy);
}

const invalidAttachments='مرفقات النسخة الاحتياطية ناقصة أو غير صالحة.';

function validateBackupTaskAttachments(projects:ProjectRecord[],value:unknown){
  const files=new Map<string,{body:string;bytes:number}>();
  let total=0;
  if(value!==undefined&&!Array.isArray(value))throw new Error(invalidAttachments);
  for(const row of (value??[]) as unknown[]){
    if(typeof row!=='object'||row===null)throw new Error(invalidAttachments);
    const {id,base64}=row as {id?:unknown;base64?:unknown};
    if(typeof id!=='string'||!id.trim()||files.has(id)||typeof base64!=='string')throw new Error(invalidAttachments);
    const bytes=taskAttachmentBase64Bytes(base64);
    if(bytes===undefined)throw new Error(invalidAttachments);
    total+=bytes;
    assertTaskAttachmentBudget(total);
    files.set(id,{body:base64,bytes});
  }
  const expected=projects.flatMap(project=>project.tasks.flatMap(task=>task.attachments||[]));
  const ids=new Set(expected.map(item=>item.id));
  if(ids.size!==expected.length||ids.size!==files.size||expected.some(item=>files.get(item.id)?.bytes!==item.size))throw new Error(invalidAttachments);
  return files;
}

async function materializeBackupTaskAttachments(projects:ProjectRecord[],value:unknown,staged:string[]):Promise<ProjectRecord[]>{
  const files=validateBackupTaskAttachments(projects,value);
  if(!files.size)return projects;
  const root=FileSystem.documentDirectory;if(!root)throw new Error('ما قدرناش نوصلو لمجلد ملفات التطبيق.');
  const directory=`${root}task-attachments/`;await FileSystem.makeDirectoryAsync(directory,{intermediates:true});
  const output:ProjectRecord[]=[];let sequence=0;
  const stamp=Date.now();
  for(const project of projects){const tasks=[];
    for(const task of project.tasks){const attachments=[];
      for(const attachment of task.attachments||[]){
        const file=files.get(attachment.id)!;
        const ext=attachment.name.match(/\.[a-zA-Z0-9]{1,10}$/)?.[0]||'';
        let uri:string;
        do{uri=`${directory}restored-${stamp}-${++sequence}${ext}`;}while((await FileSystem.getInfoAsync(uri)).exists);
        staged.push(uri);
        await FileSystem.writeAsStringAsync(uri,file.body,{encoding:FileSystem.EncodingType.Base64});
        const info=await FileSystem.getInfoAsync(uri);
        if(!info.exists||info.isDirectory||info.size!==file.bytes||
          await FileSystem.readAsStringAsync(uri,{encoding:FileSystem.EncodingType.Base64})!==file.body)throw new Error(invalidAttachments);
        attachments.push({...attachment,uri,size:info.size});
      }
      tasks.push({...task,...(task.attachments?{attachments}:{})});
    }
    output.push({...project,tasks});
  }
  return output;
}
/** Stage and verify attachment bytes before committing a portable or legacy snapshot. */
async function persistPortableSnapshot(portable:Record<string,unknown>):Promise<Record<string,unknown>>{
  const staged:string[]=[];
  try{
    const {taskAttachmentFiles,...records}=portable;
    const projects=await materializeBackupTaskAttachments(normalizeProjects(records.projects),taskAttachmentFiles,staged);
    const snapshot={...records,projects};
    await persist(snapshot,true);
    return snapshot;
  }catch(error){
    await Promise.all(staged.map(uri=>FileSystem.deleteAsync(uri,{idempotent:true}).catch(()=>undefined)));
    throw error;
  }
}

export function readAppData<T extends Record<string,unknown>>(fallback:T):Promise<T>{
  return queued(async()=>{
    try{
      const original=await readOriginal();
      if(original?.taskAttachmentFiles!==undefined)throw new Error(invalidData);
      const migrated=original===null?{}:adaptHistoricalSnapshot(original);
      lastRead=migrated.taskAttachmentFiles===undefined?migrated:await persistPortableSnapshot(migrated);
      writesBlocked=false;
      return original===null?fallback:lastRead as T;
    }catch(error){
      writesBlocked=true;
      if(error instanceof SyntaxError)throw new Error(invalidData);
      throw error;
    }
  });
}

/** Export a structurally verified original even when its financial migration requires review. */
export function exportOriginalBackup():Promise<string>{
  return queued(async()=>{
    const original=await readOriginal();
    if(original===null)throw new Error(invalidData);
    return encodeBackup(original);
  });
}

async function persist(data:Record<string,unknown>,restoring:boolean):Promise<void>{
  if(writesBlocked&&!restoring)throw new Error('توقف الحفظ لحماية البيانات الأصلية. أعد فتح التطبيق أو استرجع نسخة احتياطية صالحة.');
  const merged:Record<string,unknown>={...(restoring?{}:lastRead),...data,schemaVersion:HAMZA_SCHEMA_VERSION};
  assertBusinessShape(merged,invalidData,true);
  if(merged.taskAttachmentFiles!==undefined)throw new Error(invalidData);
  const snapshot=JSON.stringify(merged);
  const size=utf8Bytes(snapshot);
  if(size>MAX_SNAPSHOT_BYTES)throw new Error(oversized);
  const current=await AsyncStorage.getItem(HAMZA_SNAPSHOT_KEY);
  let active:Slot|undefined;
  if(current!==null){
    try {active=filePointer(current).slot;}
    catch(error){if(!restoring){writesBlocked=true;throw error;} }
  }
  const slot=active==='a'?'b':'a';
  const pointer:FilePointer={format:'file-v2',slot,size,checksum:checksum(snapshot)};
  // An interrupted write never touches the current slot or the original historical storage.
  await FileSystem.writeAsStringAsync(snapshotUri(slot),snapshot,{encoding:FileSystem.EncodingType.UTF8});
  if(await readVerified(pointer)!==snapshot)throw new Error(invalidData);
  await AsyncStorage.setItem(HAMZA_SNAPSHOT_KEY,JSON.stringify(pointer));
  lastRead=merged;
  writesBlocked=false;
}

function committedTaskFileReferences(data:Record<string,unknown>):Set<string>|undefined{
  const files=new Set<string>();
  if(!Array.isArray(data.projects))return undefined;
  for(const project of data.projects){
    if(!record(project)||!Array.isArray(project.tasks))return undefined;
    for(const task of project.tasks){
      if(!record(task))return undefined;
      if(task.attachments===undefined)continue;
      if(!Array.isArray(task.attachments))return undefined;
      for(const file of task.attachments){
        if(!record(file)||typeof file.uri!=='string')return undefined;
        files.add(file.uri);
      }
    }
  }
  return files;
}

/** Candidates come only from confirmed task removals. Unlink under the same write queue, after commit. */
export function writeAppData(data:Record<string,unknown>,unlinkCandidates:readonly string[]=[]):Promise<string[]>{
  const requested=[...new Set(unlinkCandidates)];
  return queued(async()=>{
    await persist(data,false);
    if(!requested.length)return [];
    const references=committedTaskFileReferences(lastRead);
    const root=FileSystem.documentDirectory;
    if(!references||!root)return [];
    const prefix=`${root}task-attachments/`;
    const removed:string[]=[];
    for(const uri of requested){
      // Never traverse directories, touch another app file, or unlink a shared reference.
      if(!uri.startsWith(prefix)||!/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9]{1,10})?$/.test(uri.slice(prefix.length))||references.has(uri))continue;
      try{await FileSystem.deleteAsync(uri,{idempotent:true});removed.push(uri);}
      catch{/* A leftover file is safe; retry on a later state write. */}
    }
    return removed;
  });
}

function encodeBackup(data:Record<string,unknown>):string{
  const json=JSON.stringify({schemaVersion:HAMZA_SCHEMA_VERSION,exportedAt:new Date().toISOString(),app:'HamZa',data});
  if(utf8Bytes(json)>MAX_BACKUP_BYTES)throw new Error(oversized);
  return json;
}

export async function createBackup(data:Record<string,unknown>):Promise<string>{
  if(writesBlocked)throw new Error(invalidData);
  return encodeBackup({...lastRead,...data});
}

export function decodeHamzaBackup(json:string):Record<string,unknown>{
  if(json.length>MAX_BACKUP_BYTES||utf8Bytes(json)>MAX_BACKUP_BYTES)throw new Error(oversized);
  let envelope:unknown;
  try {envelope=JSON.parse(json);} catch {throw new Error(invalidBackup);}
  if(!record(envelope)||envelope.app!=='HamZa'||envelope.schemaVersion!==HAMZA_SCHEMA_VERSION||!record(envelope.data))throw new Error(invalidBackup);
  assertBusinessShape(envelope.data,invalidBackup,true);
  return envelope.data;
}

function prepareBackup(json:string):Record<string,unknown>{
  const adapted=adaptHistoricalSnapshot(decodeHamzaBackup(json));
  assertBusinessShape(adapted,invalidBackup,true);
  return adapted;
}

/** Check format, legacy compatibility and attachment contents without replacing or staging records. */
export function checkBackupCompatibility(json:string):void{
  const adapted=prepareBackup(json);
  validateBackupTaskAttachments(normalizeProjects(adapted.projects),adapted.taskAttachmentFiles);
}

export async function restoreAppData(data:Record<string,unknown>):Promise<Record<string,unknown>>{
  assertBusinessShape(data,invalidBackup,true);
  const adapted=adaptHistoricalSnapshot(data);
  return queued(async()=>{
    if(adapted.taskAttachmentFiles!==undefined)return persistPortableSnapshot(adapted);
    await persist(adapted,true);
    return adapted;
  });
}

export function restoreBackup(json:string):Promise<Record<string,unknown>>{
  return queued(()=>persistPortableSnapshot(prepareBackup(json)));
}
