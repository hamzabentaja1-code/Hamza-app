import {isValidIsoDate} from './document-conversion';

export type ContactType = 'customer' | 'supplier';
export type ContactInteractionKind = 'call' | 'message' | 'meeting' | 'note';
export type ContactInteraction = {
  id: number;
  contactType: ContactType;
  contactId: number;
  contactName: string;
  kind: ContactInteractionKind;
  summary: string;
  createdAt: string;
  followUpDate?:string;
  completedAt?:string;
};

export function createContactInteraction(
  input: Omit<ContactInteraction, 'id' | 'createdAt' | 'completedAt'>,
  id = Date.now(),
  createdAt = new Date().toISOString(),
): ContactInteraction {
  const contactName = input.contactName.trim();
  const summary = input.summary.trim();
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(input.contactId) || input.contactId <= 0 ||
      !contactName || contactName.length > 120 || summary.length < 2 || summary.length > 1000 ||
      !['customer','supplier'].includes(input.contactType) ||
      !['call','message','meeting','note'].includes(input.kind) ||
      !Number.isFinite(Date.parse(createdAt))) {
    throw new Error('معلومات سجل التواصل غير صالحة');
  }
  const followUpDate=input.followUpDate?.trim()||undefined;
  if(followUpDate&&!isValidIsoDate(followUpDate))throw new Error('تاريخ المتابعة غير صالح.');
  return {...input, id, contactName, summary, createdAt, followUpDate};
}

export function filterContactInteractions(
  entries: ContactInteraction[],
  contactType?: ContactType,
  contactId?: number,
): ContactInteraction[] {
  return entries
    .filter(entry => (contactType === undefined || entry.contactType === contactType) &&
      (contactId === undefined || entry.contactId === contactId))
    .slice()
    .sort((a,b) => b.createdAt.localeCompare(a.createdAt) || b.id-a.id);
}


export function normalizeContactInteractions(value:unknown):ContactInteraction[]{
  if(!Array.isArray(value))return [];
  const seen=new Set<number>();
  return value.flatMap(item=>{
    if(!item||typeof item.contactName!=='string'||typeof item.summary!=='string'||typeof item.createdAt!=='string'||!Number.isSafeInteger(item.id)||seen.has(item.id))return [];
    try{
      const record=createContactInteraction(item,item.id,item.createdAt);
      seen.add(record.id);
      return [{...record,completedAt:typeof item.completedAt==='string'&&Number.isFinite(Date.parse(item.completedAt))?item.completedAt:undefined}];
    }catch{return [];}
  });
}

export function dueContactInteractions(entries:readonly ContactInteraction[],today:string):ContactInteraction[]{
  if(!isValidIsoDate(today))return [];
  return entries.filter(item=>!item.completedAt&&item.followUpDate&&item.followUpDate<=today)
    .sort((a,b)=>a.followUpDate!.localeCompare(b.followUpDate!)||a.id-b.id);
}
