import path from "node:path";
import react from "@vitejs/plugin-react-swc";
import tailwindcss from "@tailwindcss/vite";
import {defineConfig} from "vite";
const repo=path.resolve(import.meta.dirname,"../..");
export default defineConfig({
  root:import.meta.dirname,
  plugins:[
    {name:"isolated-convex",enforce:"pre",resolveId(source,importer){
      if(source==="convex/react" && importer?.startsWith(path.join(repo,"src")+path.sep)) return path.join(import.meta.dirname,"convex-fixture.ts");
    }},
    react(),tailwindcss()
  ],
  resolve:{alias:{"@/convex":path.join(repo,"convex"),"@":path.join(repo,"src")},dedupe:["react","react-dom","react/jsx-runtime"]},
  server:{host:"127.0.0.1",port:4175,strictPort:true,fs:{allow:[repo]}}
});
