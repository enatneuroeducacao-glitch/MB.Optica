// Security audit coverage for authenticated API routes and page permission groups.
import fs from "node:fs";
import path from "node:path";
import { effectivePermissions, hasPermission, API_PERMISSIONS, API_PUBLIC_AUTHENTICATED, PAGE_PERMISSIONS, PERMISSION_GROUPS, ROLE_API_PREFIXES } from "../src/lib/permissions";

const root=process.cwd();
const assert=(condition:boolean,message:string)=>{if(!condition)throw new Error("SECURITY AUDIT FAILED: "+message)};

for(const role of ["ADMIN","GERENTE","VENDEDOR","FINANCEIRO","LABORATORIO"]){
  const perms=effectivePermissions(role,{});
  assert(Object.keys(perms).length>0, role+" has no permission matrix");
}
assert(hasPermission("ADMIN",{}, "financeiro"), "ADMIN must access finance");
assert(hasPermission("ADMIN",{}, "configuracoes"), "ADMIN must access settings");
assert(!hasPermission("VENDEDOR",{}, "financeiro"), "VENDEDOR must not access finance by default");
assert(hasPermission("FINANCEIRO",{}, "financeiro"), "FINANCEIRO must access finance");
assert(!hasPermission("FINANCEIRO",{}, "estoque"), "FINANCEIRO must not access stock by default");
assert(hasPermission("LABORATORIO",{}, "estoque"), "LABORATORIO must access stock");
assert(!hasPermission("LABORATORIO",{}, "financeiro"), "LABORATORIO must not access finance");
assert(hasPermission("VENDEDOR",{financeiro:true}, "financeiro"), "explicit permission grant must be effective");
assert(!hasPermission("GERENTE",{financeiro:false}, "financeiro"), "explicit permission denial must override role default");
assert(!hasPermission("ADMIN",{}, "unknown_permission"), "unknown permission keys must be denied, including for ADMIN");
assert(!hasPermission("VENDEDOR",{}, "contabilidade"), "VENDEDOR must not access accounting");
assert(API_PERMISSIONS["/api/card-machines"]==="vendas", "card machines must use the sales permission");
assert(API_PERMISSIONS["/api/site-sync/status"]==="configuracoes", "site sync status must use settings permission");
assert(ROLE_API_PREFIXES.VENDEDOR.includes("/api/card-machines"), "VENDEDOR must be able to read card machines");
assert(ROLE_API_PREFIXES.FINANCEIRO.includes("/api/card-machines"), "FINANCEIRO must be able to read card machines");
assert(ROLE_API_PREFIXES.VENDEDOR.includes("/api/frame-adaptation-orders"), "VENDEDOR must be able to read frame adaptation orders");
assert(API_PERMISSIONS["/api/financeiro"]==="financeiro", "finance center API must be protected");
assert(API_PERMISSIONS["/api/sales"]==="vendas", "sales API must be protected by sales permission");
assert(API_PERMISSIONS["/api/users"]==="usuarios", "users API must be protected by users permission");

const walk=(dir:string):string[]=>{
  const entries=fs.readdirSync(dir,{withFileTypes:true});
  return entries.flatMap(entry=>{
    const full=path.join(dir,entry.name);
    return entry.isDirectory()?walk(full):entry.name==="route.ts"?[full]:[];
  });
};
const platformGuardedRoutes = [
  "/api/platform/organizations",
  "/api/platform/organizations/[id]/memberships",
];
for (const route of platformGuardedRoutes) {
  const relative = route.replace(/^\/api\//, "").split("/");
  const file = path.join(root, "src/app/api", ...relative, "route.ts");
  const source = fs.readFileSync(file, "utf8");
  assert(source.includes("requirePlatformAccess"), route + " must enforce persisted platform access");
}

const apiRoot=path.join(root,"src/app/api");
const missingPagePermissionGroups=[...new Set(Object.values(PAGE_PERMISSIONS).filter((key)=>!PERMISSION_GROUPS.includes(key)))];
assert(missingPagePermissionGroups.length===0, "page permissions reference unknown groups: "+missingPagePermissionGroups.join(", "));
const invalidApiPermissionGroups=[...new Set(Object.values(API_PERMISSIONS).filter((key)=>!PERMISSION_GROUPS.includes(key)))];
assert(invalidApiPermissionGroups.length===0, "API permissions reference unknown groups: "+invalidApiPermissionGroups.join(", "));

const unmapped=walk(apiRoot).map(file=>{
  const rel=path.relative(apiRoot,path.dirname(file)).split(path.sep).filter(Boolean);
  return "/api/"+rel.join("/");
}).filter(route=>!API_PUBLIC_AUTHENTICATED.has(route)&&!["/api/auth/login","/api/auth/logout","/api/auth/bootstrap","/api/health","/api/health/ready"].includes(route)&&!platformGuardedRoutes.includes(route)&&!Object.keys(API_PERMISSIONS).some(prefix=>route===prefix||route.startsWith(prefix+"/")));
assert(unmapped.length===0, "unmapped API routes: "+unmapped.join(", "));

const additionalAuthenticatedRouteFiles = [
  "src/app/api/agenda/birthdays/route.ts",
  "src/app/api/assinatura/route.ts",
  "src/app/api/card-machines/route.ts",
  "src/app/api/contabilidade/eventos/processar/route.ts",
  "src/app/api/contabilidade/lancamentos/route.ts",
  "src/app/api/contabilidade/mapeamentos/route.ts",
  "src/app/api/contabilidade/relatorios/route.ts",
  "src/app/api/contabilidade/route.ts",
  "src/app/api/entitlements/route.ts",
  "src/app/api/fiscal/produtos/lote/route.ts",
  "src/app/api/frame-adaptation-orders/route.ts",
  "src/app/api/reports/monthly-target/route.ts",
  "src/app/api/site/collections/route.ts",
  "src/app/api/site/products/[id]/route.ts",
  "src/app/api/site-sync/status/route.ts",
  "src/app/api/third-party-frames/[id]/route.ts",
  "src/app/api/third-party-frames/route.ts",
];
for (const file of additionalAuthenticatedRouteFiles) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  const handlers = [...source.matchAll(/export\s+async\s+function\s+(?:GET|POST|PUT|PATCH|DELETE)\s*\(/g)].length;
  assert(handlers > 0, file + " has no HTTP handlers");
  assert(/requireRoleAndPermission\s*\(|requireRole\s*\(|requireTenantRole\s*\(|requireUser\s*\(/.test(source), file + " must enforce authentication and authorization at the route");
}

const schema=fs.readFileSync(path.join(root,"prisma/schema.prisma"),"utf8");
assert(/model StoreSettings[\s\S]*logoData String\?/.test(schema), "StoreSettings.logoData is not persisted in Prisma schema");

const login=fs.readFileSync(path.join(root,"src/app/api/auth/login/route.ts"),"utf8");
assert(!login.includes('body.password === "admin"'), "temporary admin/admin login is still present");
assert(!login.includes('identifier === "admin"'), "temporary admin identifier is still present");

const middlewarePath=path.join(root,"src/middleware.ts");
assert(fs.existsSync(middlewarePath), "middleware must live under src/ when the app uses src/app");
assert(!fs.existsSync(path.join(root,"middleware.ts")), "root middleware must not shadow the src middleware");
const middleware=fs.readFileSync(middlewarePath,"utf8");
assert(middleware.includes("permissionForApi"), "middleware does not enforce API permissions");
assert(middleware.includes("effectivePermissionFromToken"), "middleware does not evaluate session permissions");
assert(middleware.includes("AUTH_SECRET_MISSING_OR_INVALID"), "middleware must distinguish invalid auth configuration from an invalid session");
assert(middleware.includes("status: 503"), "middleware must return 503 when AUTH_SECRET is unavailable");
assert(middleware.includes('response.headers.set("X-Content-Type-Options", "nosniff")'), "middleware security headers are missing");

const protectedRouteFiles = [
  "src/app/api/card-machines/route.ts",
  "src/app/api/cash/close/route.ts",
  "src/app/api/cash/movement/route.ts",
  "src/app/api/cash/session/route.ts",
  "src/app/api/cash/summary/route.ts",
  "src/app/api/dashboard/route.ts",
  "src/app/api/dashboard/economic-health/route.ts",
  "src/app/api/finance/accounts/route.ts",
  "src/app/api/finance/accounts/pay/route.ts",
  "src/app/api/financeiro/route.ts",
  "src/app/api/gestao/indicadores/route.ts",
  "src/app/api/orders/route.ts",
  "src/app/api/orders/[id]/status/route.ts",
  "src/app/api/payment-methods/route.ts",
  "src/app/api/payment-methods/[id]/route.ts",
  "src/app/api/pix-keys/route.ts",
  "src/app/api/relatorios/route.ts",
  "src/app/api/sales/route.ts",
  "src/app/api/stock/route.ts",
  "src/app/api/stock/adjustment/route.ts",
  "src/app/api/stock/entry/route.ts",
  "src/app/api/stock/exit/route.ts",
  "src/app/api/stock/devolution/route.ts",
  "src/app/api/stock/inventory/route.ts",
  "src/app/api/stock/movements/route.ts",
];
for (const file of protectedRouteFiles) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  const handlers = [...source.matchAll(/export\s+async\s+function\s+(?:GET|POST|PUT|PATCH|DELETE)\s*\(/g)].length;
  const combinedGuards = [...source.matchAll(/requireRoleAndPermission\s*\(/g)].length;
  // Tenant-scoped routes enforce the persisted organization role and then the
  // explicit permission separately; count that pair as a combined guard.
  const tenantPermissionGuards = [...source.matchAll(/requireTenantRole\s*\([\s\S]{0,500}?hasPermission\s*\(/g)].length;
  assert(handlers > 0, file + " has no HTTP handlers");
  assert(combinedGuards + tenantPermissionGuards >= handlers, file + " has a handler without combined role and permission enforcement");
}

console.log("Security audit: PASS");
console.log("Profiles checked: ADMIN, GERENTE, VENDEDOR, FINANCEIRO, LABORATORIO");
console.log("API permission map checked: "+Object.keys(API_PERMISSIONS).length+" prefixes");
console.log("Logo persistence, session permissions, temporary login and explicit API role+permission guards: PASS");
