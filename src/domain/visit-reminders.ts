import type {FieldVisit} from './field-agenda';
import type {AppLanguage} from '../i18n';

export const VISIT_REMINDER_TAG='hamza-visit-v1';
export const VISIT_REMINDER_LEAD_MS=30*60_000;
export type VisitReminder={id:string;fireAt:number};

function appointmentTime(date:string,time:string):number|undefined{
  if(!/^\d{4}-\d\d-\d\d$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return;
  const [year,month,day]=date.split('-').map(Number),[hour,minute]=time.split(':').map(Number);
  const value=new Date(year,month-1,day,hour,minute,0,0);
  if(value.getFullYear()!==year||value.getMonth()!==month-1||value.getDate()!==day||value.getHours()!==hour||value.getMinutes()!==minute)return;
  return value.getTime();
}

export function desiredVisitReminders(visits:readonly FieldVisit[],language:AppLanguage,now:number):VisitReminder[]{
  const desired=new Map<number,VisitReminder>();
  for(const visit of visits){
    if(visit.status!=='scheduled'||!visit.date||!visit.time||!visit.technicianId||!Number.isSafeInteger(visit.id)||visit.id<1)continue;
    const start=appointmentTime(visit.date,visit.time);
    if(start===undefined)continue;
    const fireAt=start-VISIT_REMINDER_LEAD_MS;
    // Do not reissue an already due alert on each restart.
    if(fireAt<=now)continue;
    desired.set(visit.id,{id:`${VISIT_REMINDER_TAG}-${visit.id}-${fireAt}-${language}`,fireAt});
  }
  return [...desired.values()].sort((a,b)=>a.fireAt-b.fireAt);
}

export function planVisitReminderSync(desired:readonly VisitReminder[], scheduled:readonly {id:string;tag:unknown}[]){
  const want=new Set(desired.map(item=>item.id));
  const managed=new Set(scheduled.filter(item=>item.tag===VISIT_REMINDER_TAG&&item.id.startsWith(VISIT_REMINDER_TAG+'-')).map(item=>item.id));
  return {
    cancel:[...managed].filter(id=>!want.has(id)),
    add:desired.filter(item=>!managed.has(item.id)),
  };
}
