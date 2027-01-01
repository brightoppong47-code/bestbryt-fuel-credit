import { httpRouter } from "convex/server";
import { auth } from "./auth";
const http = httpRouter();
auth.addHttpRoutes(http);
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { readWebhookBody, requireTestKey, TEST_REFERENCE, validTestWebhook } from "./lib/paystackTest";
http.route({ path: "/paystack/test-webhook", method: "POST", handler: httpAction(async (ctx, request) => {
  try { requireTestKey(); } catch { return new Response(null, { status: 503 }); }
  let body: Uint8Array;
  try { body = await readWebhookBody(request); } catch { return new Response(null, { status: 413 }); }
  if (!await validTestWebhook(body, request.headers)) return new Response(null, { status: 401 });
  let event;
  try { event = JSON.parse(new TextDecoder().decode(body)); } catch { return new Response(null, { status: 400 }); }
  if (event?.event === "charge.success" && event.data?.domain === "test" && typeof event.data.reference === "string" && TEST_REFERENCE.test(event.data.reference)) {
    // Durable scheduling: acknowledge only after the verification task is saved.
    // Verify through Paystack's API as well; webhook contents never credit debt.
    await ctx.runMutation(internal.paystackTests.enqueueVerification, { reference: event.data.reference });
  }
  return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
}) });
http.route({path:"/smart-trading/demo-history",method:"POST",handler:httpAction(async(ctx,req)=>{
  const config=await ctx.runQuery(internal.smartTrading.connection,{});
  if(!config||req.headers.get("Authorization")!=="Bearer "+config.bridgeSecret)return new Response(null,{status:403});
  const fields=await req.json() as {account?:string;driver?:string};
  if(typeof fields.account!=="string"||!fields.account.trim()||fields.account.length>120)return new Response(null,{status:400});
  const result=await ctx.runQuery(internal.smartTrading.demoHistory,{account:fields.account});
  return Response.json(result,{status:result?200:404,headers:{"Cache-Control":"no-store"}});
})});
export default http;
