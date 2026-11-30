import test from 'node:test';
import assert from 'node:assert/strict';
import { createSheetText, estimateSheetTextBounds, detectSheetTextCollisions } from './sheet-text.mjs';

test('sheet text normalization provides paper-space defaults and rejects blank text',()=>{
  assert.throws(()=>createSheetText({text:'  '}),/cannot be empty/);
  const t=createSheetText({text:'FIELD NOTE',xMm:20});
  assert.equal(t.xMm,20); assert.equal(t.rotationDeg,0); assert.equal(t.fontSizeMm,3);
});

test('rotated sheet text bounds account for angle',()=>{
  const a=estimateSheetTextBounds(createSheetText({text:'TEST',xMm:10,yMm:10,rotationDeg:0}));
  const b=estimateSheetTextBounds(createSheetText({text:'TEST',xMm:10,yMm:10,rotationDeg:90}));
  assert.notEqual(Math.round(a.right-a.left),Math.round(b.right-b.left));
});

test('sheet collision analysis reports overlapping text and overflow',()=>{
  const a=createSheetText({id:'a',text:'NOTE A',xMm:20,yMm:30});
  const b=createSheetText({id:'b',text:'NOTE B',xMm:20,yMm:30});
  const warnings=detectSheetTextCollisions([a,b],[],{width:297,height:210});
  assert.ok(warnings.some(w=>w.type==='overlap'));
  assert.ok(detectSheetTextCollisions([createSheetText({text:'OUT',xMm:2,yMm:2})],[],{width:297,height:210}).some(w=>w.type==='overflow'));
});

test('custom sheet text collision analysis includes layout obstacles',()=>{
  const t=createSheetText({text:'TITLE',xMm:20,yMm:20});
  assert.ok(detectSheetTextCollisions([t],[{id:'block',label:'Title block',left:15,right:60,bottom:10,top:25}],{width:297,height:210}).some(w=>w.type==='overlap'));
});

test('invalid stored text geometry and malformed layout obstacles are ignored safely',()=>{
  assert.equal(estimateSheetTextBounds({text:'BAD',xMm:NaN,yMm:2,fontSizeMm:3}),null);
  const text=createSheetText({id:'valid',text:'VALID',xMm:30,yMm:30});
  assert.doesNotThrow(()=>detectSheetTextCollisions([text],[null,{}, {left:0,right:NaN,bottom:0,top:10}],{width:297,height:210}));
});
