// Compare the actual detached S2Code contract with T3lood's original pin.
// Use check_contract.py with Node 26 and a lock-identical dependency checkout.
import {registerHooks} from 'node:module'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const [source, deps, upstream] = process.argv.slice(2)
if (!upstream) throw new Error('run via check_contract.py with S2Code and dependency directories')
const prior = 'b4b620e1445f8589d65af3269d372353a6230e51'
const stock = '819d33588f557bae09925fd91edb656095f67904'
for (const path of ['pnpm-lock.yaml','packages/contracts/package.json']) {
  assert(readFileSync(join(source,path)).equals(readFileSync(join(deps,path))),path+' does not match')
}
const base = pathToFileURL(resolve(source,'packages/contracts/src')+'/').href
const modules = pathToFileURL(resolve(deps,'packages/contracts/package.json')).href
const old = 'file:///__t3_pin__/packages/contracts/src/'
registerHooks({
  resolve(id,context,next) {
    if (id==='effect'||id.startsWith('effect/')) return next(id,{...context,parentURL:modules})
    const fromOld = context.parentURL?.startsWith(old)
    if (id.startsWith('@t3tools/contracts/')) id=(fromOld?old:base)+id.split('/').at(-1)+'.ts'
    if (id.startsWith(old)||(fromOld&&id.startsWith('.'))) return {shortCircuit:true,url:new URL(id,context.parentURL).href}
    return next(id,context)
  },
  load(url,context,next) {
    if (!url.startsWith(old)) return next(url,context)
    return {shortCircuit:true,format:'module-typescript',source:readFileSync(join(upstream,'packages/contracts/src',url.slice(old.length)),'utf8')}
  }
})
const Schema = await import('effect/Schema')
const newer = await import(base+'settings.ts')
const older = await import(old+'settings.ts')
const defaults = mod => Schema.encodeSync(mod.ServerSettings)(mod.DEFAULT_SERVER_SETTINGS)
const before = defaults(older), after = defaults(newer)
const added = Object.keys(after).filter(k=>!(k in before))
const changed = Object.keys(after).filter(k=>k in before && JSON.stringify(before[k])!==JSON.stringify(after[k]))
const removed = Object.keys(before).filter(k=>!(k in after))
const client = Schema.decodeUnknownSync(newer.ServerSettingsFullWire)(before)
const extract = keys => Object.fromEntries(keys.map(k=>[k,after[k]]))
console.log(JSON.stringify({prior,stock,priorCount:Object.keys(before).length,clientCount:Object.keys(client).length,added:extract(added),changed:extract(changed),removed}))

// Compare the declared Blood field defaults independent of the native digest test.
// Interpret only the object defaults here. Every leaf is a JSON literal in schemas.blood.
const schemas = new Map([...readFileSync(new URL('../../src/schemas.blood',import.meta.url),'utf8')
  .matchAll(/^    ([A-Za-z][A-Za-z0-9.]*) (\S.*)$/gm)].map(([,name,body])=>[name,body]))
function split(text,sep) {
  let depth=0,start=0,parts=[]
  for (const [i,ch] of text.split('').entries()) {
    if (ch==='('||ch==='['||ch==='{') depth++
    else if (ch===')'||ch===']'||ch==='}') depth--
    else if (depth===0&&ch===sep) {parts.push(text.slice(start,i));start=i+1}
  }
  parts.push(text.slice(start))
  return parts
}
function fill(name, obj) {
  if (!obj || typeof obj!=='object'||Array.isArray(obj)) return obj
  const body=schemas.get(name)??name
  const type=split(body,'|').find(t=>t.startsWith('('))
  if (!type) return obj
  const result={}
  for (const field of split(type.slice(1,type.lastIndexOf(')')),',')) {
    const colon=field.indexOf(':')
    const key=field.slice(0,colon).replace(/[!~?]+$/,'')
    const [ty,literal]=split(field.slice(colon+1),'=')
    if (key in obj) result[key]=fill(ty,obj[key])
    else if (literal!==undefined) result[key]=fill(ty,JSON.parse(literal))
    else if (field.slice(0,colon).endsWith('!')) result[key]=null
    else assert(field.slice(0,colon).includes('?'),key+' has no default in '+name)
  }
  return result
}
const declared=fill('settings',{})
const digest = newer.SERVER_SETTINGS_DEFAULTS_DIGEST
assert.deepStrictEqual(declared,after)
assert.deepStrictEqual(Schema.encodeSync(newer.ServerSettings)(Schema.decodeUnknownSync(newer.ServerSettingsFullWire)(declared)),after)
console.log(JSON.stringify({test:'declared defaults and stock full-wire decode',keys:Object.keys(declared).length,digest}))
assert(readFileSync(new URL('../../src/config.blood',import.meta.url),'utf8').includes('SETTINGS_DIGEST: str = "'+digest+'"'))
const seat = {driver:'acpRegistry',enabled:false,disableOnUsageLimit:true,
   usageLimitDisabled:{at:'2026-12-28T08:00:00.000Z',message:'Synthetic quota',account:'test',reportedBy:'local',resetAt:'2026-12-28T09:00:00.000Z'}}
const inputs={providerInstances:{a:seat},projectSettingsOverrides:{p:{providerInstances:{a:{enabled:true}}}}}
const decoded = Schema.decodeUnknownSync(newer.ServerSettings)(inputs)
assert.deepStrictEqual(Schema.encodeSync(newer.ServerSettings)(decoded).providerInstances.a,seat)
assert.equal(newer.resolveProjectProviderInstanceEnabled(decoded,'p','a'),false)
assert.equal(newer.resolveProjectProviderInstanceEnabled({...decoded,providerInstances:{a:{driver:'acpRegistry',enabled:false}}},'p','a'),true)
assert.equal(newer.resolveProviderInstanceEnabled({driver:'githubCopilot'}),false)
assert.equal(Schema.decodeUnknownSync(newer.ServerSettings)({telemetryTier:'future'}).telemetryTier,'off')
console.log(JSON.stringify({test:'stock provider override, quota and unknown telemetry tier',pass:true}))
