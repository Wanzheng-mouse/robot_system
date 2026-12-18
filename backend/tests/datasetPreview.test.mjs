import test from 'node:test';
import assert from 'node:assert/strict';
import {parseBoxes} from '../routes/datasetPreview.js';

test('合成数据集预览转换水平框并跳过损坏记录',()=>{
  const result=parseBoxes('0 .5 .5 .5 .5\n1 .5 .5 .5 .5\n0 x y z w',{class_names:['a'],box_format:'hbb'});
  assert.equal(result.invalid,2);
  assert.deepEqual(result.boxes[0].points,[.25,.25,.75,.25,.75,.75,.25,.75]);
});
test('合成数据集保留旋转框顶点顺序',()=>{
  const points=[.5,0,1,.5,.5,1,0,.5];
  assert.deepEqual(parseBoxes('1 '+points.join(' '),{class_names:['a','b'],box_format:'obb'}).boxes,[{id:1,points}]);
});
