import {test,expect} from "@playwright/test";
const card=(page,name)=>page.locator('[data-slot="card"]').filter({has:page.getByText(name,{exact:true})});
test.beforeEach(async({page})=>{
  const errors=[],forbidden=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(["127.0.0.1","localhost"].includes(url.hostname))return route.continue();
    if(url.hostname.includes("convex")||url.hostname.includes("bestbrytventures"))forbidden.push(url.hostname);
    return route.abort();
  });
  page.__errors=errors;page.__forbidden=forbidden;
});
test.afterEach(async({page})=>{
  expect(page.__errors).toEqual([]);
  expect(page.__forbidden).toEqual([]);
});
async function open(page,url="/settings?tab=team"){
  await page.goto(url);await expect(page.getByRole("heading",{name:"Settings",exact:true})).toBeVisible();
}
async function noOverflow(page){expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);}
test("users and branch tabs fit the viewport",async({page},info)=>{
  await open(page);await expect(page.getByRole("heading",{name:"Users",exact:true})).toBeVisible();
  await expect(page.getByText("North Staff",{exact:true})).toBeVisible();await noOverflow(page);
  await page.screenshot({path:info.outputPath("users.png"),fullPage:true});
  await page.getByRole("button",{name:"Branches",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Branches",exact:true})).toBeVisible();await noOverflow(page);
  await page.screenshot({path:info.outputPath("branches.png"),fullPage:true});
});
test("branch shortcuts show effective assignments and survive refresh",async({page})=>{
  await open(page,"/settings?tab=branches");
  await card(page,"East").getByRole("link",{name:"View branch users"}).click();
  await expect(page.getByLabel("Filter branch")).toHaveValue("east");
  await expect(page.getByText("East Staff",{exact:true})).toBeVisible();
  await expect(page.getByText("North Staff",{exact:true})).toHaveCount(0);
  await expect(page.getByText("Training Owner",{exact:true})).toBeVisible();
  await page.reload();await expect(page.getByLabel("Filter branch")).toHaveValue("east");
  await page.getByRole("button",{name:"Clear user filters"}).click();
  await expect(page.getByText("North Staff",{exact:true})).toBeVisible();
  await expect(page.getByLabel("Filter branch")).toHaveValue("all");
});
test("branch editing preserves code and deactivation requires confirmation",async({page})=>{
  await open(page,"/settings?tab=branches");
  await card(page,"North").getByRole("button",{name:"Edit branch"}).click();
  await expect(page.getByLabel("Branch code")).toBeDisabled();
  await page.getByLabel("Branch name").fill("North Central");
  await page.getByRole("button",{name:"Save branch",exact:true}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card(page,"North Central").getByText("NOR",{exact:true})).toBeVisible();
  await card(page,"North Central").getByRole("button",{name:"Mark inactive"}).click();
  expect(await page.evaluate(()=>window.__fuelHarness.state.actions.filter(x=>x.args.isActive===false).length)).toBe(0);
  await page.getByRole("button",{name:"Confirm branch status"}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card(page,"North Central").getByText("Inactive",{exact:true})).toBeVisible();
});
test("creates a dummy branch through the real form",async({page})=>{
  await open(page,"/settings?tab=branches");
  await page.getByRole("button",{name:"Add Branch",exact:true}).click();
  await page.getByLabel("Branch name").fill("West");
  await page.getByLabel("Branch code").fill("wst");
  await expect(page.getByLabel("Branch code")).toHaveValue("WST");
  await page.getByRole("button",{name:"Create branch",exact:true}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card(page,"West").getByText("WST",{exact:true})).toBeVisible();
});
test("creates a dummy staff account with an active branch",async({page})=>{
  await open(page);
  await page.getByRole("button",{name:"Create user",exact:true}).click();
  await page.getByLabel("Full name").fill("New Training User");
  await page.getByLabel("Email",{exact:true}).fill("training@example.test");
  await page.getByLabel("Initial password").fill("Dummy-password-123!");
  await page.getByLabel("Assigned branch",{exact:true}).selectOption("north");
  await page.getByRole("button",{name:"Create account",exact:true}).click();
  await expect(page.getByText("Account created for training@example.test.",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await expect(page.getByText("New Training User",{exact:true})).toBeVisible();
  await noOverflow(page);
});
test("changes staff assignment and protects the current owner role",async({page})=>{
  await open(page);
  await expect(card(page,"Training Owner").getByRole("button",{name:"Role / branches"})).toBeDisabled();
  await card(page,"North Staff").getByRole("button",{name:"Role / branches"}).click();
  await page.getByLabel("Assigned Branch *",{exact:true}).click();
  await page.getByRole("option",{name:"East (EAS)",exact:true}).click();
  await page.getByRole("button",{name:"Save Role",exact:true}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card(page,"North Staff")).toContainText("Staff · East");
});
test("account suspension requires a reason and records dummy history",async({page})=>{
  await open(page);
  await card(page,"North Staff").getByRole("button",{name:"Deactivate",exact:true}).click();
  await expect(page.getByRole("button",{name:"Suspend account",exact:true})).toBeDisabled();
  await page.getByLabel("Reason",{exact:true}).fill("Training access review");
  await page.getByRole("button",{name:"Suspend account",exact:true}).click();
  await expect(page.getByText(/Account updated/)).toBeVisible();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await expect(card(page,"North Staff").getByRole("button",{name:"Reactivate",exact:true})).toBeVisible();
  await card(page,"North Staff").getByRole("button",{name:"Account history",exact:true}).click();
  await expect(page.getByText("account disabled",{exact:true})).toBeVisible();
  await expect(page.getByText("Training access review",{exact:true})).toBeVisible();
});
test("profile saving locks the form until the dummy response",async({page})=>{
  await open(page);
  await page.evaluate(()=>{window.__fuelHarness.state.delay=1500;});
  await card(page,"North Staff").getByRole("button",{name:"Edit",exact:true}).click();
  await page.getByLabel("Full name",{exact:true}).fill("Renamed Training Staff");
  await page.getByRole("button",{name:"Save changes",exact:true}).click();
  await expect(page.getByLabel("Full name",{exact:true})).toBeDisabled();
  await expect(page.getByRole("button",{name:"Cancel",exact:true})).toBeDisabled();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Renamed Training Staff",{exact:true})).toBeVisible();
});
test("activities and audit display empty dummy results clearly",async({page})=>{
  await open(page);
  await page.getByRole("tab",{name:"User Activities",exact:true}).click();
  await page.getByLabel("Team member",{exact:true}).selectOption("northStaff");
  await expect(page.getByText("No recorded activity matches these filters.",{exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Audit Log",exact:true}).click();
  await expect(page.getByText("Account security",{exact:true})).toBeVisible();
  await noOverflow(page);
});
test("non-admin Settings does not mount private directories",async({page})=>{
  await page.goto("/settings?tab=branches&role=staff");
  await expect(page.getByRole("alert")).toHaveText("Administrator access required.");
  expect(await page.evaluate(()=>window.__fuelHarness.state.queries.every(q=>q==="users:getCurrentUserData"))).toBe(true);
  expect(await page.evaluate(()=>window.__fuelHarness.state.actions.length)).toBe(0);
});
