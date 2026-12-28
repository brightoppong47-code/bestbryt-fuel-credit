import path from "node:path";
import {defineConfig} from "@playwright/test";
const repo=path.resolve(import.meta.dirname,"../..");
export default defineConfig({
  testDir:import.meta.dirname,
  testMatch:"*.browser.mjs",
  fullyParallel:false,workers:1,retries:0,
  timeout:30000,globalTimeout:600000,
  reporter:[["list"],["html",{outputFolder:path.join(repo,"admin-browser-report"),open:"never"}]],
  outputDir:path.join(repo,"admin-browser-results"),
  use:{baseURL:"http://127.0.0.1:4175",trace:"retain-on-failure",screenshot:"only-on-failure"},
  projects:[
    {name:"desktop",use:{browserName:"chromium",viewport:{width:1440,height:1000}}},
    {name:"phone",use:{browserName:"chromium",viewport:{width:390,height:844},isMobile:true,hasTouch:true}}
  ],
  webServer:{cwd:repo,command:"pnpm exec vite --config tests/admin-browser/vite.config.mjs",url:"http://127.0.0.1:4175",reuseExistingServer:false,timeout:120000}
});
