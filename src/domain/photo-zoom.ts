export type ZoomSize={width:number;height:number};
export type ZoomPoint={x:number;y:number};
export type ZoomPosition=ZoomPoint&{scale:number};
export const INITIAL_PHOTO_ZOOM:ZoomPosition={scale:1,x:0,y:0};
export const MAX_PHOTO_ZOOM=5;

const clamp=(value:number,limit:number)=>Math.max(-limit,Math.min(limit,value));
export function constrainPhotoZoom(position:ZoomPosition,viewport:ZoomSize,image?:ZoomSize):ZoomPosition{
  if(!(viewport.width>0&&viewport.height>0)||!Number.isFinite(position.scale))return INITIAL_PHOTO_ZOOM;
  const scale=Math.max(1,Math.min(MAX_PHOTO_ZOOM,position.scale));
  const natural=image&&image.width>0&&image.height>0?image:viewport;
  const fit=Math.min(viewport.width/natural.width,viewport.height/natural.height);
  const horizontal=Math.max(0,(natural.width*fit*scale-viewport.width)/2);
  const vertical=Math.max(0,(natural.height*fit*scale-viewport.height)/2);
  return {scale,x:clamp(Number.isFinite(position.x)?position.x:0,horizontal)||0,y:clamp(Number.isFinite(position.y)?position.y:0,vertical)||0};
}

/** Keep the same photo point under the pinch midpoint as scale and midpoint change. */
export function movePhotoZoom(start:ZoomPosition,scale:number,oldCenter:ZoomPoint,newCenter:ZoomPoint,viewport:ZoomSize,image?:ZoomSize):ZoomPosition{
  const nextScale=Math.max(1,Math.min(MAX_PHOTO_ZOOM,scale));
  const ratio=nextScale/start.scale;
  return constrainPhotoZoom({
    scale:nextScale,
    x:newCenter.x+(start.x-oldCenter.x)*ratio,
    y:newCenter.y+(start.y-oldCenter.y)*ratio,
  },viewport,image);
}
