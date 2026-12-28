import {test,expect} from "@playwright/test";
for(const role of ["owner","staff","branch_secretary","risk_manager","financial_officer"]){
 test(role+" dashboard fits and only offers role actions",async({page},info)=>{
  const errors=[],external=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",route=>{
   const host=new URL(route.request().url()).hostname;
   if(host==="127.0.0.1"||host==="localhost")return route.continue();
   if(host.includes("convex")||host.includes("bestbrytventures"))external.push(host);
   return route.abort();
  });
  await page.goto("/dashboard?role="+role);
  await expect(page.getByRole("heading",{name:"My Dashboard",exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Customers owing",exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Inactive customers",exact:true})).toBeVisible();
  if(role==="financial_officer"||role==="risk_manager"){
   await expect(page.getByRole("link",{name:"Issue fuel credit",exact:true})).toHaveCount(0);
   await expect(page.getByRole("link",{name:"Register customer",exact:true})).toHaveCount(0);
  }else await expect(page.getByRole("link",{name:"Issue fuel credit",exact:true})).toBeVisible();
  if(["owner","financial_officer","risk_manager"].includes(role)){
   await page.getByLabel("Dashboard branch",{exact:true}).selectOption("east");
   await expect(page.getByText("Showing: East",{exact:true})).toBeVisible();
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath(role+"-dashboard.png"),fullPage:true});
  expect(errors).toEqual([]);expect(external).toEqual([]);
 });
}
