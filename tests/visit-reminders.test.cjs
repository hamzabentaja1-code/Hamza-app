const test=require('node:test');
const assert=require('node:assert/strict');
const {desiredVisitReminders,planVisitReminderSync,VISIT_REMINDER_TAG}=require('../.test-build/domain/visit-reminders');

const visit={id:65,date:'2031-01-19',time:'10:00',technicianId:3,status:'scheduled'};
const before=new Date(2031,0,19,8,0).getTime();

test('plans one local reminder before a scheduled intervention; excludes closed, invalid and already-due entries',()=>{
  const planned=desiredVisitReminders([
    visit,{...visit,id:66,status:'requested'},{...visit,id:67,status:'cancelled'},{...visit,id:68,status:'completed'},
    {...visit,id:69,date:'2031-02-30'},{...visit,id:70,time:'08:15'},{...visit,id:71,technicianId:undefined},
  ],'AR',before);
  assert.deepEqual(planned.map(row=>row.fireAt),[new Date(2031,0,19,9,30).getTime()]);
});

test('keeps existing alerts on restart and cancels/replaces old alerts on edit or switch-off; leaves unrelated alerts alone',()=>{
  const previous=desiredVisitReminders([visit],'AR',before);
  const existing=[{id:previous[0].id,tag:VISIT_REMINDER_TAG},{id:'other',tag:'unrelated'}];
  assert.deepEqual(planVisitReminderSync(previous,existing),{cancel:[],add:[]});
  const updated=desiredVisitReminders([{...visit,time:'13:30'}],'FR',before);
  assert.deepEqual(planVisitReminderSync(updated,existing),{cancel:[previous[0].id],add:updated});
  assert.deepEqual(planVisitReminderSync([],existing),{cancel:[previous[0].id],add:[]});
});
