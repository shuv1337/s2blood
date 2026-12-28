// Use the stock UI on the persistent localhost listener. Only boolean assertions leave this process.
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

const [root, playwright, executablePath] = process.argv.slice(2);
let stage = "input";
let browser;
try {
  const {origin, url, scopes} = JSON.parse(readFileSync(0, "utf8"));
  const link = new URL(url);
  if (link.hostname !== "127.0.0.1" || link.protocol !== "http:" || link.origin !== origin ||
      link.pathname !== "/pair" || !link.hash.startsWith("#token=") || Number(link.port) < 32768) {
    throw new Error("Expected the isolated loopback pairing URL");
  }
  const fixture = file => import(pathToFileURL(join(root, "fixture", file)));
  const {check, jsonFrames, openRpc, responseJson, until} = await fixture("rpc.mjs");
  const {createFixtureThread, detail, dispatch, message} = await fixture("parity.mjs");
  stage = "launch";
  const {chromium} = await import(pathToFileURL(playwright));
  browser = await chromium.launch({executablePath, headless:true,
    args:["--disable-background-networking", "--disable-component-update", "--disable-sync",
          "--disable-default-apps", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]});
  const context = await browser.newContext({viewport:{width:1440,height:1000},locale:"en-US",
    timezoneId:"America/Los_Angeles",serviceWorkers:"block"});
  await context.route("**/*", route => new URL(route.request().url()).origin === origin ?
    route.continue() : route.abort("blockedbyclient"));
  stage = "pinned-client";
  const app = context.request;
  const index = await app.get(origin+"/", {maxRedirects:0});
  check(index.status()===200 && (await index.body()).equals(readFileSync(join(root,"client/index.html"))),
        "Different client index");
  const descriptor = await responseJson(await app.get(origin+"/.well-known/t3/environment"),200);
  check(descriptor.orchestrationProtocolVersion===2, "Expected protocol 2");
  const page = await context.newPage();
  let shell = false;
  let sent = false;
  page.on("websocket", socket => {
    const address = new URL(socket.url());
    if (address.protocol !== "ws:" || address.host !== link.host || address.pathname !== "/ws") return;
    const ids = new Set();
    socket.on("framesent", ({payload})=>{
      try {
        for (const f of jsonFrames(payload.toString())) {
          if (f.tag==="orchestration.subscribeShell") ids.add(String(f.id));
          if (f.tag==="orchestration.dispatchCommand" && f.payload?.type==="message.dispatch") sent=true;
        }
      } catch { /* irrelevant control frame */ }
    });
    let parts = "";
    socket.on("framereceived", ({payload})=>{
      const raw = payload.toString();
      if (raw.startsWith("\u001e")) {parts+=raw.slice(1);return}
      try {
        for (const f of jsonFrames(parts+raw)) {
          if (f._tag==="Chunk" && ids.has(String(f.requestId)) &&
              f.values.some(v=>v.kind==="snapshot" || v.kind==="synchronized")) shell=true;
        }
      } catch { /* irrelevant control frame */ }
      parts="";
    });
  });
  stage = "pair-and-subscribe";
  await page.goto(url,{waitUntil:"domcontentloaded"});
  await until(()=>shell);
  const session = await responseJson(await app.get(origin+"/api/auth/session"),200);
  const granted = session.permissions ?? session.scopes;
  check(session.authenticated && Array.isArray(granted) && scopes.length===granted.length &&
        scopes.every(s=>granted.includes(s)), "Unexpected permission set");
  check(!page.url().includes("#token="), "Pairing fragment not cleared");
  stage = "synthetic-project";
  const projectId="demo-project";
  const project = await responseJson(await app.post(origin+"/api/projects/mutate", {
    data:{type:"project.create",commandId:"demo-create-project",projectId,
          title:"S2Blood · isolated",workspaceRoot:join(root,"workspace")}}),200);
  check(project.id===projectId, "Project mismatch");
  stage = "synthetic-thread";
  const threadId="demo-"+randomUUID();
  const seed="Hello from a synthetic workspace.";
  const rpc=await openRpc(app,origin);
  try {
    await createFixtureThread(rpc,{projectId,threadId,title:"Try the local mock agent"});
    await dispatch(rpc,message(threadId,threadId+"-seed",seed));
  } finally {
    rpc.close();
  }
  await until(async()=>{
    const {projection}=await detail(app,origin,threadId);
    return projection.runs.some(run=>run.status==="completed" && run.providerInstanceId==="benchMock");
  });
  // A fresh profile may still show a draft or welcome page. Open the stock
  // thread permalink and verify this transcript before typing in its composer.
  stage="open-permalink";
  const threadPath="/"+encodeURIComponent(descriptor.environmentId)+"/"+encodeURIComponent(threadId);
  await page.goto(origin+threadPath, {waitUntil:"domcontentloaded"});
  stage="selected-thread";
  await until(()=>new URL(page.url()).pathname===threadPath);
  stage="seed-message";
  await page.locator("[data-timeline-row-id]").getByText(seed,{exact:true}).first()
    .waitFor({timeout:20000});
  check(new URL(page.url()).pathname===threadPath, "Unexpected thread");
  stage="composer";
  const composer=page.locator('[data-chat-composer-form="true"] [contenteditable="true"]');
  await composer.waitFor({timeout:20000});
  await composer.fill("S2Blood synthetic browser turn");
  await composer.press("Enter");
  stage="mock-reply";
  const reply=page.locator("[data-timeline-row-id]").getByText("S2Blood synthetic browser reply",{exact:true}).first();
  await reply.waitFor({timeout:20000});
  stage="reply-in-selected-thread";
  await until(async()=>{
    const {projection}=await detail(app,origin,threadId);
    return projection.runs.length===2 &&
      projection.runs.every(run=>run.status==="completed" && run.providerInstanceId==="benchMock");
  });
  stage="reload";
  await page.reload({waitUntil:"domcontentloaded"});
  await reply.waitFor({timeout:20000});
  check(new URL(page.url()).pathname===threadPath, "Reload changed thread");
  await browser.close();
  browser=undefined;
  process.stdout.write(JSON.stringify({ok:true,pinnedIndex:true,paired:true,protocol2:shell,
    composer:true,reply:true,reloaded:true,wsSend:sent}));
} catch {
  process.stdout.write(JSON.stringify({ok:false,stage}));
  process.exitCode=1;
} finally {
  if (browser) await browser.close().catch(()=>{});
}
