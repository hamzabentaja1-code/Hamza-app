import {useCallback,useEffect,useRef,useState} from 'react';
import {AppState,Platform} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import type {FieldVisit} from './domain/field-agenda';
import {desiredVisitReminders,planVisitReminderSync,VISIT_REMINDER_TAG} from './domain/visit-reminders';
import {translate,type AppLanguage} from './i18n';

const preferenceKey='hamza:visit-reminders:v1';
const channelId='hamza-visit-reminders';
type Status='off'|'checking'|'ready'|'permission'|'error';
export type VisitReminderControls={supported:boolean;enabled:boolean;ready:boolean;busy:boolean;status:Status;setEnabled:(value:boolean)=>void};

if(Platform.OS==='android')Notifications.setNotificationHandler({
  handleNotification:async notification=>{
    const managed=notification.request.content.data?.hamzaType===VISIT_REMINDER_TAG;
    return {shouldShowBanner:managed,shouldShowList:managed,shouldPlaySound:false,shouldSetBadge:false};
  },
});

export function useVisitReminders(visits:readonly FieldVisit[],language:AppLanguage,dataReady:boolean):VisitReminderControls{
  const supported=Platform.OS==='android';
  const [preference,setPreference]=useState<boolean>();
  const [status,setStatus]=useState<Status>('off');
  const [busy,setBusy]=useState(false);
  const [activation,setActivation]=useState(0);
  const togglePending=useRef(false);
  const queue=useRef<Promise<void>>(Promise.resolve());
  const current=useRef({visits,language,dataReady,preference});
  current.current={visits,language,dataReady,preference};
  const tr=(value:string)=>translate(language,value);
  useEffect(()=>{
    if(!supported)return;
    let active=true;
    AsyncStorage.getItem(preferenceKey).then(value=>{if(active)setPreference(value==='1');}).catch(()=>{
      if(active)setStatus('error');
    });
    const app=AppState.addEventListener('change',state=>{if(state==='active')setActivation(value=>value+1);});
    return ()=>{active=false;app.remove();};
  },[supported]);

  useEffect(()=>{
    if(!supported||!dataReady||preference===undefined)return;
    let obsolete=false;
    const sync=async()=>{
      if(obsolete)return;
      if(preference)setStatus('checking');
      try{
        let granted=preference&&(await Notifications.getPermissionsAsync()).granted;
        if(granted){
          await Notifications.setNotificationChannelAsync(channelId,{name:tr('تذكيرات مواعيد التدخلات'),importance:Notifications.AndroidImportance.DEFAULT,sound:null,showBadge:false});
          const channel=await Notifications.getNotificationChannelAsync(channelId);
          granted=channel!==null&&channel.importance!==Notifications.AndroidImportance.NONE;
        }
        const all=await Notifications.getAllScheduledNotificationsAsync();
        const plan=planVisitReminderSync(granted?desiredVisitReminders(visits,language,Date.now()):[],
          all.map(notification=>({id:notification.identifier,tag:notification.content.data?.hamzaType})));
        for(const id of plan.cancel){
          if(obsolete)return;
          await Notifications.cancelScheduledNotificationAsync(id);
        }
        for(const reminder of plan.add){
          if(obsolete)return;
          if(reminder.fireAt<=Date.now())continue;
          await Notifications.scheduleNotificationAsync({
            identifier:reminder.id,
            content:{
              title:tr('تذكير بموعد التدخل'),
              body:tr('عندك موعد تدخل قريب. حل الأجندة فـHamZa للتفاصيل.'),
              data:{hamzaType:VISIT_REMINDER_TAG},
            },
            trigger:{type:Notifications.SchedulableTriggerInputTypes.DATE,date:reminder.fireAt,channelId},
          });
        }
        if(!obsolete)setStatus(!preference?'off':granted?'ready':'permission');
      }catch{if(!obsolete)setStatus('error');}
    };
    queue.current=queue.current.then(sync,sync);
    return ()=>{obsolete=true;};
  },[supported,dataReady,preference,visits,language,activation]);

  const setEnabled=useCallback((value:boolean)=>{
    if(!supported||!current.current.dataReady||current.current.preference===undefined||togglePending.current)return;
    togglePending.current=true;setBusy(true);
    void (async()=>{
      try{
        if(value){
          await Notifications.setNotificationChannelAsync(channelId,{
            name:translate(current.current.language,'تذكيرات مواعيد التدخلات'),importance:Notifications.AndroidImportance.DEFAULT,sound:null,showBadge:false,
          });
          const before=await Notifications.getPermissionsAsync();
          const granted=before.granted||(before.canAskAgain&&(await Notifications.requestPermissionsAsync()).granted);
          if(!granted){setStatus('permission');return;}
        }
        await AsyncStorage.setItem(preferenceKey,value?'1':'0');
        if(value)setStatus('checking');
        setPreference(value);
      }catch{setStatus('error');}
      finally{togglePending.current=false;setBusy(false);}
    })();
  },[supported]);
  return {supported,enabled:preference===true,ready:dataReady&&preference!==undefined,busy,status,setEnabled};
}
