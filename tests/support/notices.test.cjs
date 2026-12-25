const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const express = require("express");
const jwt = require("jsonwebtoken");

test("scheduled notices, consent, protected inbox and simultaneous workers", {
  skip: !process.env.SUPPORT_TEST_DATABASE_URL && "Only run against an isolated migrated database",
}, async t => {
  const owner = randomUUID(), admin = randomUUID(), other = randomUUID();
  const to = "593990000045", operator = "593990000046";
  Object.assign(process.env, { DATABASE_URL: process.env.SUPPORT_TEST_DATABASE_URL,
    JWT_ACCESS_SECRET: randomUUID(), WHATSAPP_PHONE_NUMBER_ID: randomUUID(), WHATSAPP_TOKEN: "mock",
    ENABLE_WHATSAPP_CATALOG_REPLIES: "true", NEXT_PUBLIC_APP_URL: "https://example.org", WHATSAPP_SUPPORT_ALERT_PHONE: operator });
  const db = require("../../src/prisma/client").default;
  const transport = require("../../src/services/notification/whatsapp.service");
  const send = t.mock.method(transport, "sendWhatsAppText", async () => "wamid.mock");
  const { processNotices } = require("../../src/services/notification/proactive");
  const { caseNotice, followCases } = require("../../src/services/notification/case-notices");
  const { supportCommand } = require("../../src/services/whatsapp/whatsapp-support");
  const { recordWhatsAppChatActivity, whatsappChatKey } = require("../../src/services/whatsapp/whatsapp-chat-consent.service");
  const { changeCase, newCase } = require("../../src/services/support/support.service");
  const app = express();
  app.use(express.json(), require("../../src/routes/notification/notification.routes").default);
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const request = async (actor, path, method = "GET") => fetch("http://127.0.0.1:" + server.address().port + path, {
    method, headers: actor ? { authorization: "Bearer " + jwt.sign({ id: actor }, process.env.JWT_ACCESS_SECRET, {expiresIn:"5m"}) } : {},
  });
  const activity = (from, body, ago) => db.$transaction(tx => recordWhatsAppChatActivity(tx, {
    type: "text", timestamp: String(Math.floor(Date.now()/1000) - ago), text: { body }, from,
  }, false));
  const hour = 3600000;
  const tick = () => processNotices(new Date(Date.now() + 1000));
  const keys = [owner, admin, other], contactHash = whatsappChatKey(to);
  const eventId = randomUUID(), ticketId = randomUUID(), categoryId = randomUUID();
  t.after(async () => {
    server.close();
    await db.supportCase.deleteMany({where:{chatKey:contactHash}});
    await db.whatsAppChatConsent.deleteMany({where:{contactHash:{in:[contactHash,whatsappChatKey(operator)]}}});
    await db.notification.deleteMany({where:{userId:{in:keys}}});
    await db.paymentAttempt.deleteMany({where:{ticketId}});
    await db.ticketItem.deleteMany({where:{ticketId}});
    await db.ticket.deleteMany({where:{id:ticketId}});
    await db.eventAttendance.deleteMany({where:{eventId}});
    await db.event.deleteMany({where:{id:eventId}});
    await db.category.deleteMany({where:{id:categoryId}});
    await db.user.deleteMany({where:{id:{in:keys}}});
    await db.$disconnect();
  });
  await db.user.createMany({data:keys.map(id=>({ id, username:id,email:id+"@example.org",password:"unused",role:id===admin?"admin":"user" }))});
  await activity(operator,"ACTIVAR SEGUIMIENTO",10);
  await activity(to,"ACTIVAR SEGUIMIENTO",10);
  const receipt = await supportCommand(to,"Asesor: Me cobraron dos veces",randomUUID(),new Date());
  const code = receipt.match(/TNT-[A-F0-9]{12}/)[0];
  await Promise.all([tick(),tick()]);
  assert.equal(send.mock.callCount(),1);
  assert.equal(send.mock.calls[0].arguments[0],operator);
  const staff = await db.notification.findFirstOrThrow({where:{userId:admin,title:"Caso urgente"}});
  assert.equal((await request(null,"/inbox")).status,401);
  assert.equal((await request(owner,"/user/"+admin)).status,403);
  assert.equal((await request(owner,"/"+staff.id+"/read","PATCH")).status,404);
  assert.equal((await request(owner,"/"+staff.id,"DELETE")).status,404);
  assert.equal((await request(admin,"/"+staff.id+"/read","PATCH")).status,200);
  await changeCase(code,admin,{version:1,change:{action:"claim"}});
  await Promise.all([followCases(new Date(Date.now()+11*60000)),followCases(new Date(Date.now()+11*60000))]);
  assert.equal(await db.notification.count({where:{userId:admin,title:"Caso sin respuesta"}}),1);
  await tick();
  assert.equal(send.mock.callCount(),3);
  assert.ok(send.mock.calls.some(({arguments:args})=>args[0]===to && args[1].includes("sigue abierto")));
  await changeCase(code,admin,{version:2,change:{action:"resolve"}});
  await activity(to,"CANCELAR SEGUIMIENTO",1);
  await activity(to,"ACTIVAR SEGUIMIENTO",4);
  await tick();
  assert.equal(send.mock.callCount(),3);
  const web = await db.$transaction(async tx=>{
    const row=await tx.supportCase.create({data:{ownerId:owner,...newCase("No tengo entrada")}});
    await caseNotice(tx,row,"customer");
    return row;
  });
  await changeCase(web.code,admin,{version:1,change:{action:"claim"}});
  await changeCase(web.code,admin,{version:2,change:{action:"reply",body:"Necesitamos tu respuesta."}});
  await followCases(new Date(Date.now()+13*hour));
  await followCases(new Date(Date.now()+14*hour));
  const inbox = await (await request(owner,"/inbox")).json();
  assert.equal(inbox.unread,2);
  assert.ok(inbox.items.every(i=>i.href==="/soporte?caso="+web.code));
  assert.equal((await request(owner,"/read-all","PATCH")).status,204);
  assert.equal((await (await request(owner,"/inbox")).json()).unread,0);

  await db.category.create({data:{id:categoryId,name:"Test"}});
  await db.event.create({data:{id:eventId,title:"Prueba",slug:eventId,description:"Test",mediaType:"image",mediaUrl:"test",cost:10,location:"Quito",eventDate:new Date(Date.now()+20*hour),attendees:1,userId:other,categoryId}});
  await db.ticket.create({data:{id:ticketId,userId:owner,subTotal:10,tax:0,total:10,itemsInOrder:1,
    TicketItem:{create:{eventId,quantity:1,price:10}},payment:{create:{createdAt:new Date(Date.now()-10*60000)}},
    whatsappConfirmation:{create:{recipient:to,verifiedAt:new Date(),status:"sent"}}}});
  await tick();
  assert.equal(await db.notification.count({where:{userId:owner,title:"Pago pendiente"}}),1);
  await db.ticket.update({where:{id:ticketId},data:{isPaid:true,payment:{update:{status:"approved"}}}});
  await db.eventAttendance.create({data:{userId:owner,eventId,createdAt:new Date(Date.now()-hour)}});
  await db.whatsAppChatConsent.update({where:{contactHash},data:{followAllowed:true,lastInboundAt:new Date(Date.now()-25*hour)}});
  await Promise.all([tick(),tick()]);
  assert.equal(send.mock.callCount(),3);
  assert.equal(await db.notification.count({where:{userId:owner,title:"Compra confirmada"}}),1);
  assert.equal(await db.notification.count({where:{userId:owner,title:{contains:"24 horas"}}}),1);
  await activity(to,"Hola",0);
  await db.event.update({where:{id:eventId},data:{eventDate:new Date(Date.now()+hour)}});
  await tick();
  assert.equal(send.mock.callCount(),4);
  assert.equal(send.mock.calls[3].arguments[0],to);
  assert.doesNotMatch(send.mock.calls[3].arguments[1],/Prueba|QR/);
  await tick();
  assert.equal(send.mock.callCount(),4);
  send.mock.mockImplementationOnce(async()=>{throw new transport.WhatsAppSendRejected(429)});
  const key = "access:" + randomUUID();
  await db.noticeJob.create({data:{key,source:ticketId,kind:"access"}});
  await tick();
  assert.equal((await db.noticeJob.findUnique({where:{key}})).status,"pending");
  await db.noticeJob.update({where:{key},data:{dueAt:new Date()}});
  send.mock.mockImplementationOnce(async()=>{throw Error("timeout")});
  await tick();
  await tick();
  assert.equal((await db.noticeJob.findUnique({where:{key}})).status,"unknown");
  assert.equal(send.mock.callCount(),6);
  await db.paymentAttempt.update({where:{ticketId},data:{status:"canceled",ticket:{update:{isPaid:false}}}});
  await tick();
  assert.equal(await db.notification.count({where:{userId:owner,title:"Compra cancelada"}}),1);
});
