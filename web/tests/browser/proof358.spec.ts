import { optional } from "../../mock/optional.ts";
import { test, expect, part, startLater } from "./orchard.ts";
test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false });
test("focus around the checkbox", async ({page, orchard})=>{
 const ordering=["normal","first","during","last"][Math.floor(test.info().repeatEachIndex/2)%4];
 const second=test.info().repeatEachIndex%2===0;
 if(second) orchard.mock.project("prj-orchard").agent = { accountId: "acc-codex" };
 const task=optional(orchard.mock);
 if(!second) task.design.publication={number:1,revision:1,by:"Drew",at:new Date().toISOString()};
 await orchard.open("tasks/t-guide?show=design");
 if(second){
   const other=await page.context().newPage();
   await other.goto(orchard.url+"#/tasks/t-guide?show=design");
   await (await startLater(other)).click();
   await expect(other.getByRole("list", { name: "The way of this task" })).toContainText("Switch it on");
   await other.close();
   await page.bringToFront();
   await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
 }
 const change=part(page,"Brief").getByRole("button",{name:"Change this"});
 await expect(change).toBeVisible();
 await page.evaluate(order=>{
   const w=window as any;
   w.counts={};
   w.count358=(key)=>w.counts[key]=(w.counts[key]||0)+1;
   for(const event of ['scroll','focusin','click','change']) addEventListener(event,()=>w.count358(event),true);
   const resize=new ResizeObserver(()=>w.count358('dockSize')); resize.observe(document.querySelector('#dock'));
   for (const [proto,method] of [[HTMLElement.prototype,"focus"],[Element.prototype,"scrollIntoView"]]){
      const old=proto[method];proto[method]=function(...args){w.count358(method);return old.apply(this,args)};
   }
   if(order!=="normal") w.wait358=new Promise(resolve=>w.release358=resolve);
 },ordering);
 await change.click();
 const tick=page.getByRole("region",{name:/^Approve r/}).getByRole("checkbox",{name:second ? /^Include Log check/ : /^Include Rollout/});
 if(ordering!=="normal") await page.waitForFunction(()=>window.counts.waiting===2);
 if(ordering==="first") await page.evaluate(()=>window.release358());
 if(ordering==="during") await page.evaluate(()=>addEventListener("pointerdown",()=>window.release358(),{once:true}));
 await tick.click();
 if(ordering==="last") await page.evaluate(()=>window.release358());
 await expect(tick).toBeChecked();
 async function sample(){
   return page.evaluate(async()=>{
     const positions=new Set();
     for(let i=0;i<10;i++){
       await new Promise(done=>requestAnimationFrame(done));
       positions.add(JSON.stringify(Array.from(document.querySelectorAll("#approve input[type=checkbox]")).map(e=>e.getBoundingClientRect())));
     }
     return {...window.counts,positions:positions.size};
   });
 }
 const first=await sample(),end=await sample();
 console.log("counts358",second,ordering,JSON.stringify(first),JSON.stringify(end));
 expect(end.write).toBe(2);
 expect(end.change).toBe(1);
 expect(end.positions).toBe(1);
 expect(end.released??0).toBe(ordering==="normal"?0:2);
 expect(orchard.sent().filter(x=>x.path.endsWith("/approve")).length).toBe(second?1:0);
});
