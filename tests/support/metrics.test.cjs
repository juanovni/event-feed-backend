const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const jwt = require("jsonwebtoken");
const express = require("express");

test("support metrics distinguish valid responses, recurrence, reassignments and live backlog", {
  skip: !process.env.SUPPORT_TEST_DATABASE_URL && "Use a separate migrated PostgreSQL database",
}, async t => {
  process.env.DATABASE_URL = process.env.SUPPORT_TEST_DATABASE_URL;
  process.env.JWT_ACCESS_SECRET = randomUUID();
  const db = require("../../src/prisma/client").default;
  const { supportMetrics } = require("../../src/services/support/support-metrics");
  const app = express();
  app.use(require("../../src/routes/support/support.routes").default);
  const server = app.listen(0,"127.0.0.1");
  await new Promise(resolve => server.once("listening",resolve));
  const ids = [randomUUID(),randomUUID(),randomUUID()];
  const [buyer,ana,luis] = ids;
  const chatKey = randomUUID();
  t.after(async () => {
    server.close();
    await db.supportCase.deleteMany({where:{chatKey}});
    await db.user.deleteMany({where:{id:{in:ids}}});
    await db.$disconnect();
  });
  await db.user.createMany({data:ids.map(id => ({id, username:id, email:id+"@example.org", password:"test", role:id===buyer?"user":"admin"}))});
  const get = (actor, query="") => fetch("http://127.0.0.1:" + server.address().port + "/admin/metrics" + query, {
    headers: actor ? {authorization:"Bearer " + jwt.sign({id:actor},process.env.JWT_ACCESS_SECRET,{expiresIn:"5m"})} : {},
  });
  assert.equal((await get(null)).status,401);
  assert.equal((await get(buyer)).status,403);
  assert.equal((await get(ana,"?days=999")).status,400);
  assert.equal((await get(ana,"?channel=other")).status,400);
  const now = new Date("2026-12-20T12:00:00.000Z");
  const opened = new Date("2026-12-14T05:00:00.000Z");
  const at = seconds => new Date(+opened + seconds * 1000);
  const read = (filters={}) => supportMetrics({days:"7",channel:"all",page:0,...filters},now);
  const empty = await read();
  assert.equal(+empty.start,+opened);
  assert.equal(empty.summary.median,null);
  assert.deepEqual(empty.categories,[]);
  const event = (kind,actorId,seconds,delivery=null,body="private") => ({kind,actorId,createdAt:at(seconds),body,delivery});
  const add = (data, entries=[]) => db.supportCase.create({data:{
    code:"TNT-"+randomUUID().replaceAll("-","").slice(0,12).toUpperCase(),
    ownerId:buyer, category:"payment", priority:"HIGH", createdAt:opened, waitingSince:opened,
    ...data, entries:{create:entries},
  }});
  await add({status:"RESOLVED"},[
    event("system",luis,5),event("agent",ana,60),event("agent",ana,90),
    event("system",ana,120,null,"Caso resuelto."),event("customer",null,130),event("customer",null,140),
    event("agent",luis,180),event("resolution",luis,240),
  ]);
  await add({status:"RESOLVED",createdAt:at(1)},[event("system",ana,151,null,"Caso resuelto.")]);
  await add({ownerId:null,chatKey,recipient:"593990000000",lastInboundAt:opened,status:"WAITING",assigneeId:ana,followUpAt:at(300)},[
    event("agent",ana,3,"rejected"),event("agent",ana,4,"unknown"),event("agent",ana,5,"sending"),
    event("agent",luis,180,"accepted"),
  ]);
  const old = await add({createdAt:at(-1),category:"access",priority:"URGENT",followUpAt:at(6)});
  await add({status:"IN_PROGRESS",assigneeId:ana,followUpAt:null,category:"tickets"},[
    event("overdue",null,120),event("system",null,200,null,"Se alertó al equipo por falta de respuesta."),
  ]);
  await add({status:"OPEN",category:"tickets",followUpAt:new Date(+now+5000)});
  const data = await read();
  assert.deepEqual(data.summary,{total:5,answered:2,resolved:2,reopened:1,median:120,average:120,p90:168,followup:50,resolution:195});
  assert.deepEqual(data.live,{pending:3,overdue:2,urgent:1,unassigned:1});
  assert.equal(data.cases[0].code,old.code);
  assert.equal(data.categories[0].repeats,1);
  assert.equal(data.categories[1].alerted,1);
  assert.deepEqual(data.agents.find(a=>a.name===ana),{ name:ana,handled:1,replies:2,first:1,median:60,followup:null,resolved:1,pending:1,overdue:1 });
  assert.deepEqual(data.agents.find(a=>a.name===luis),{ name:luis,handled:2,replies:2,first:1,median:180,followup:50,resolved:1,pending:0,overdue:0 });
  assert.equal((await read({channel:"WhatsApp"})).summary.median,180);
  assert.equal((await read({channel:"Assistant"})).summary.median,60);
  assert.equal((await read({priority:"URGENT"})).summary.total,0);
  assert.equal((await read({priority:"URGENT"})).live.overdue,1);
  const response = await get(ana,"?channel=Assistant&priority=HIGH");
  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"no-store");
  for(const secret of [chatKey,buyer,"593990000000","private"]) assert.ok(!JSON.stringify(data).includes(secret));
  for(let i=0;i<5;i++) await add({followUpAt:at(1)});
  const first = await read(), second = await read({page:1});
  assert.equal(first.cases.length,5);
  assert.equal(second.cases.length,2);
  assert.equal(new Set([...first.cases,...second.cases].map(c=>c.code)).size,7);
});
