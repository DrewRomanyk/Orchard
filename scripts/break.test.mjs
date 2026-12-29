import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const parts = 'github/parts';
for(const [script,original,broken,file,name] of [
 ['divide','b.alone - a.alone','0',parts,'every division plays'],
 ['divide','b.seconds - a.seconds','a.seconds - b.seconds',parts,'every division plays'],
 ['divide','parts[at - 1].items.has(item)','true',parts,'every division plays'],
 ['divide','parts[at - 1].items.has(item)','false',parts,'every division plays'],
 ['divide','["panel",','["pages",',parts,'a check goes into more parts'],
 ['places','most: 24','most: 23',parts,'a check can have no more jobs'],
 ['rust-tests','alone: isDemo','alone: () => false','rust-tests','the demos get separate'],
 ['rust-tests','weights[one.key]','undefined','rust-tests','the demos get separate'],
 ['rust-tests','isNew ? weightOf(one)','isNew ? 1','rust-tests','a fresh computer starts'],
 ['rust-tests','length: times','length: 1','rust-tests','the demos get separate'],
 ['rust-tests','times === 1 && ran.length','times === 2 && ran.length','rust-tests','a fresh computer starts'],
 ['check','one.repeats ? item.seconds : secondsOfPage','secondsOfPage','check','a long Host test leaves'],
 ['check','secondsOfPage(keyOf(item), weights)','item.seconds','check','page and Host tests follow'],
 ['check','if (isDividedWhole && !one.repeats)','if (false)','check','page and Host tests follow'],
 ['divide','WEIGHTS.pages[key] ?? 1','WEIGHTS.pages[key] ?? 2',parts,'the last successful whole check'],
 ['github/weights','run?.event !== "push"','false',parts,'the last successful whole check'],
 ['github/weights','job.head_sha === run.head_sha','true',parts,'the last successful whole check'],
 ['github/weights','Math.max(0.01, seconds)','seconds',parts,'the last successful whole check'],
 ['github/parts','if (uneven)','if (false)',parts,'another copy never'],
 ['github/parts','if (state === "success" && !event().pull_request)','if (true)',parts,'the last successful whole check'],
 ['github/parts','const copies = Number','const copies = 1 || Number',parts,'another copy never'],
 ['github/parts','if (expected.size !== all.length)','if (false)',parts,'another copy never'],
 ['github/parts','!expected.has(key)','false',parts,'another copy never'],
 ['divide','panel --grep @mac','panel --grep nothing',parts,'a check goes into more parts'],
 ['rust-tests','isBusy && isDemo(test)','false','rust-tests','only one test of the demo'],
 ['github/weights','if (!result) return {};','if (!result) return {bad:1};',parts,'the last successful whole check'],
]) test('Notice the break in '+script+' at '+original,()=>{
 const path='scripts/'+script+'.mjs', was=readFileSync(path,'utf8');
 const run=()=>spawnSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern='+name,'scripts/'+file+'.test.mjs'],{encoding:'utf8',timeout:60000,env:{...process.env,NODE_TEST_CONTEXT:undefined}});
 const good=run();
 assert.equal(good.status,0,good.stdout+good.stderr);
 assert(good.stdout.includes('ok 1 - '+name),good.stdout);
 try {
   assert(was.includes(original),original);
   writeFileSync(path,was.replace(original,broken));
   const red=run();
   assert.equal(red.status,1,red.stdout+red.stderr);
   assert(red.stdout.includes('not ok 1 - '+name),red.stdout);
 } finally { writeFileSync(path,was); }
});
