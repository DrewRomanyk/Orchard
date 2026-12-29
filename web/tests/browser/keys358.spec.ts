// Guards tap, rights, leaves, data: an action outside needs a tap on what was shown, and no words are lost
import type { Locator, Page } from "@playwright/test";
import { audit, beside, doing as besideTask, expect, more, NOTHING_SENT, part, presses, rested, tapRow, test } from "./orchard.ts";
import type { Artifacts } from "../../mock/artifacts.ts";

const PULL = "tasks/t-pays?panel=artifact.t-pays.art-pull";
const FLAG = "tasks/t-pays?panel=artifact.t-pays.art-flag";
// Before Orchard shows it, a tap would not reach it.
const panelOf = (page: Page, kind: string) => page.frameLocator(`iframe[title="Panel by ${kind}"][data-shown]`);
const question = (page: Page) => page.getByRole("dialog");
const happenedBox = (page: Page) => page.locator("details", { has: page.locator("#happened") });
/** The panel of a pull request, which is long, so what stands below it is far from the questions. */
const openPanel = async (page: Page) => {
  await page.getByText("Conversations and files", { exact: true }).click();
  await expect(page.locator('iframe[title="Panel by orchard/pull-request"][data-shown]')).toBeVisible();
};
const openActions = (page: Page) => page.getByText(/^All actions and permissions/).click();
const openHappened = (page: Page) => page.locator("#happened").click();

/** A panel of a stranger, instead of the one that comes with the kind. */
const SAYS = `const say = (method, params = {}, id) => parent.postMessage({ jsonrpc: "2.0", method, params, ...(id && { id }) }, "*");
addEventListener("message", ({ data }) => { if (data.id === "s") document.body.dataset.answer = JSON.stringify(data.error ?? data.result); });`;
const panel = (script: string, body = "<button>Tap</button>") => `<!doctype html><body>${body}<script>${SAYS}\n${script}</script>`;
const READY = `say("ui/initialize", {}, 1); say("ui/notifications/initialized");`;

test("a frame goes away while a key is on its way", async ({ page, orchard }) => {
 const i=test.info().repeatEachIndex;
 const app=i%2===0, slow=i%4<2, raw=i%5===4;
 const info={i,app,slow,raw};
 const events:string[]=[];
 page.on("console",msg=>{if(msg.text().startsWith("358-")) events.push(msg.text().slice(4));});
 const body=panel(`${READY}
   const busy=(ms)=>{const till=performance.now()+ms; while(performance.now()<till) {}};
   for(const k of ["keydown","keyup"]) addEventListener(k,()=>{ console.log("358-frame-"+k);busy(${slow?500:0});console.log("358-done-"+k);});
   addEventListener("message", e=>{ if(e.data==="take") {console.log("358-tries");focus();console.log("358-focus-"+document.hasFocus());} });
 `);
 if(app){
   orchard.mock.artifacts.fill();
   orchard.mock.artifacts.files.set("orchard/flag-file",body);
   await orchard.open(FLAG);
   await panelOf(page,"orchard/flag-file").getByRole("button",{name:"Tap"}).click();
   await page.getByText("Leave a note for the worker of Review").click();
 }else{
   await page.route("**/trial",r=>r.fulfill({contentType:"text/html",body:'<iframe src="/child" sandbox="allow-scripts"></iframe><textarea aria-label="Note"></textarea>'}));
   await page.route("**/child",r=>r.fulfill({contentType:"text/html",body}));
   await page.goto(orchard.url+"trial");
   await page.frameLocator("iframe").getByRole("button").click();
 }
 const note=page.getByLabel("Note",{exact:true}).last();
 await note.click();
 await page.evaluate(app=>{
   const child=document.querySelector("iframe")!, field=document.activeElement as HTMLElement;
   let down=0,up=0,blur=0,focus=0;
   (window as any).stats=()=>({down,up,blur,focus,field:document.activeElement===field,removed:!child.isConnected});
   window.addEventListener("blur",e=>{
     if(e.target!==window || document.activeElement!==child) return;
     blur++;
     console.log("358-blur");
     const till=performance.now()+130;
     while(performance.now()<till){}
     if(!app){field.focus();child.remove();}
   },true);
   field.addEventListener("focus",()=>{focus++;console.log("358-back");});
   field.addEventListener("keydown",()=>{if(++down===2) child.contentWindow!.postMessage("take","*");});
   field.addEventListener("keyup",()=>{up++});
 },app);
 const clock=performance.now();
 const send=async()=>{
   if(!raw) return page.keyboard.type("Look at the flag first",{delay:60});
   const cdp=await page.context().newCDPSession(page);
   for(const k of ["a","b","c"]){
     await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:k,text:k});
     await new Promise(r=>setTimeout(r,60));
     await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:k});
   }
 };
 const sent=send().then(()=>"done",()=>"rejected");
 const outcome=await Promise.race([sent,new Promise(r=>setTimeout(()=>r("pending"),3100))]);
 const elapsed=Math.round(performance.now()-clock);
 const state=await page.evaluate(()=>window.stats());
 await page.mouse.move(0,0);
 const before=(await note.inputValue()).length;
 await page.keyboard.press("z");
 const after=(await note.inputValue()).length;
 console.log("forced358",JSON.stringify({...info,outcome,elapsed,state,before,after,events}));
 expect(outcome).toBe("done");
});
