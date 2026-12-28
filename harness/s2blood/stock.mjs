import {registerHooks} from "node:module";
import {resolve,join} from "node:path";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";
const source = resolve(process.env.S2CODE_SOURCE);
const deps = resolve(process.env.S2CODE_DEPS ?? source);
const base = pathToFileURL(resolve(source, "packages/contracts/src") + "/").href;
const modules = pathToFileURL(resolve(deps, "packages/contracts/package.json")).href;
for (const path of ["pnpm-lock.yaml", "packages/contracts/package.json"]) {
  assert(readFileSync(join(source,path)).equals(readFileSync(join(deps,path))), path+" does not match");
}
registerHooks({
  resolve(id, context, next) {
    if (id === "effect" || id.startsWith("effect/")) return next(id,{...context,parentURL:modules});
    if (id.startsWith("@t3tools/contracts/")) return next(base+id.split("/").at(-1)+".ts",context);
    return next(id,context);
  }
});
export const Schema = await import("effect/Schema");
const {WsRpcGroup} = await import(base+"rpc.ts");
const {ManagedPolicyDocument} = await import(base+"managedPolicy.ts");
export const contracts = {WsRpcGroup, ManagedPolicyDocument};
