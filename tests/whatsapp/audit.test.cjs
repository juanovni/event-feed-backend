const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, createHmac } = require("node:crypto");
const express = require("express");
process.env.WHATSAPP_PHONE_NUMBER_ID = "123";
process.env.WHATSAPP_TOKEN = "mock";
process.env.WHATSAPP_APP_SECRET = randomUUID();
process.env.ENABLE_WHATSAPP_AUTO_CONFIRMATION = "false";
process.env.WHATSAPP_PURCHASE_TEMPLATE_NAME = "";

test("signed webhook deduplicates, ignores other lines and preserves opt-out across disabled confirmations", {
  skip: !process.env.SUPPORT_TEST_DATABASE_URL && "Requires an isolated PostgreSQL test database",
}, async t => {
  process.env.DATABASE_URL = process.env.SUPPORT_TEST_DATABASE_URL;
  const db = require("../../src/prisma/client").default;
  const { whatsappChatKey } = require("../../src/services/whatsapp/whatsapp-chat-consent.service");
  const app = express();
  app.use(require("../../src/routes/whatsapp/whatsapp.routes").default);
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const from = "593000000008";
  const contactHash = whatsappChatKey(from);
  const id = randomUUID();
  t.after(async () => {
    server.close();
    await db.whatsAppInboundMessage.deleteMany({where:{id}});
    await db.whatsAppChatConsent.deleteMany({where:{contactHash}});
    await db.$disconnect();
  });
  const lastInboundAt = new Date(Date.now()-5000);
  await db.whatsAppChatConsent.create({data:{contactHash, lastInboundAt, allowed:true, decisionAt:lastInboundAt}});
  const post = (line, signed=true) => {
    const message = {id, from, timestamp:String(Math.floor(Date.now()/1000)), type:"text", text:{body:"CANCELAR AVISOS"}};
    const value = {metadata:{phone_number_id:line}, messages:[message]};
    const body = JSON.stringify({object:"whatsapp_business_account", entry:[{changes:[{field:"messages",value}]}]});
    const headers = {"Content-Type":"application/json"};
    if (signed) headers["x-hub-signature-256"] = "sha256="+createHmac("sha256",process.env.WHATSAPP_APP_SECRET).update(body).digest("hex");
    return fetch("http://127.0.0.1:"+server.address().port+"/webhook",{method:"POST",headers,body});
  };
  assert.equal((await post("123",false)).status,401);
  assert.equal((await post("456")).status,200);
  assert.equal(await db.whatsAppInboundMessage.count({where:{id}}),0);
  for (let i=0;i<2;i++) assert.equal((await post("123")).status,200);
  assert.equal(await db.whatsAppInboundMessage.count({where:{id}}),1);
  process.env.ENABLE_WHATSAPP_AUTO_CONFIRMATION = "true";
  assert.equal((await db.whatsAppChatConsent.findUnique({where:{contactHash}})).allowed,false);
});

test("confirmation checks current payment and never records an ambiguous response as sent", async t => {
  const client = require("../../src/prisma/client");
  const original = client.default;
  const { processWhatsAppConfirmations } = require("../../src/services/whatsapp/whatsapp-purchase-confirmation.service");
  const statuses = [];
  const deliveries = ["canceled","ambiguous","approved"].map(ticketId => ({
    ticketId, recipient:"593000000008", verifiedAt:new Date(), attempts:0, usesChatConsent:false,
  }));
  client.default = {
    ticket:{findUnique: async ({where}) => {
      assert.equal(where.isPaid,true);
      return where.id === "canceled" ? null : {id:where.id};
    }},
    whatsAppPurchaseConfirmation:{
      findMany: async () => deliveries,
      updateMany: async () => ({count:1}),
      update: async ({data}) => statuses.push(data.status),
    },
  };
  t.after(()=>{client.default=original;});
  let requests=0;
  t.mock.method(global,"fetch",async ()=>Response.json(++requests===1 ? {} : {messages:[{id:"mock"}]}));
  await processWhatsAppConfirmations(new URL("https://example.org"));
  assert.equal(requests,2);
  assert.deepEqual(statuses,["skipped","failed","sent"]);
});
