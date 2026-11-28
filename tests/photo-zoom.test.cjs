const assert=require('node:assert/strict');
const test=require('node:test');
const {constrainPhotoZoom,movePhotoZoom,INITIAL_PHOTO_ZOOM,MAX_PHOTO_ZOOM}=require('../.test-build/domain/photo-zoom.js');
const viewport={width:300,height:500};
const wide={width:1200,height:400};

test('fit, resize and scale limits keep the photo from disappearing',()=>{
  assert.deepEqual(constrainPhotoZoom({scale:.3,x:100,y:70},viewport,wide),INITIAL_PHOTO_ZOOM);
  assert.deepEqual(constrainPhotoZoom({scale:10,x:10000,y:-10000},viewport,wide),{scale:MAX_PHOTO_ZOOM,x:600,y:0});
  assert.deepEqual(constrainPhotoZoom({scale:2,x:-200,y:50},viewport,{width:200,height:1000}),{scale:2,x:0,y:50});
  assert.deepEqual(constrainPhotoZoom({scale:2,x:100,y:100},{width:0,height:500}),INITIAL_PHOTO_ZOOM);
});

test('pinch anchors the image point under the fingers and allows a two-axis pan when supported',()=>{
  const source={width:600,height:1000};
  const zoom=movePhotoZoom(INITIAL_PHOTO_ZOOM,2,{x:45,y:70},{x:45,y:70},viewport,source);
  assert.deepEqual(zoom,{scale:2,x:-45,y:-70});
  assert.deepEqual(movePhotoZoom(zoom,2,{x:45,y:70},{x:75,y:110},viewport,source),{scale:2,x:-15,y:-30});
});
