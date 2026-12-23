export type AdminRole='SUPER_ADMIN'|'VENUE_ADMIN'
export interface AdminSession {
  admin:{id:string;email:string;displayName:string;role:AdminRole;venueOwner?:boolean}
  csrfToken:string
  capabilities:{writes:boolean;venueAccess?:boolean;limitedDirector?:boolean;directorMarketing?:boolean;productionBonusWrites:boolean;productionAchievementWrites:boolean;productionEntitlementWrites:boolean;demo:boolean;onboardingDrafts?:boolean;onboardingIntegrations?:boolean;onboardingInvitations?:boolean;onboardingProvisioning?:boolean;onboardingDatabaseBootstrap?:boolean;onboardingAccess?:boolean;onboardingWrite?:boolean;onboardingInvitationOwner?:boolean;onboardingSupport?:boolean;onboardingWorkflow?:boolean;onboardingPosProxy?:boolean;tenantCrmReads?:boolean;tenantCrmContactCreate?:boolean;tenantCrmActivationChecks?:boolean;crmOnboarding?:boolean;beerIntake?:boolean;beerInventory?:boolean}
}
interface GuestSession {authenticated:false;demo?:boolean;invitations?:boolean}
export interface ApiVenue {
  serviceEndsAt?:string
  id:string;companyId:string;companyCode:string;companyName:string;code:string;name:string;address:string|null;legacyBarId:string|null;accessKind?:'owner'|'trusted'|'viewer'
}
export class ApiError extends Error {
  status:number;code:string;details?:unknown
  constructor(status:number,code:string,message:string,details?:unknown){super(message);this.status=status;this.code=code;this.details=details}
}
let csrf=''
async function request<T>(path:string,init:RequestInit={}):Promise<T>{
  const headers=new Headers(init.headers),method=String(init.method||'GET').toUpperCase()
  if(init.body&&!headers.has('content-type'))headers.set('content-type','application/json')
  if(!['GET','HEAD'].includes(method)&&csrf)headers.set('x-csrf-token',csrf)
  const response=await fetch(path,{...init,headers,credentials:'same-origin'})
  const data=await response.json().catch(()=>({})) as Record<string,unknown>
  if(!response.ok)throw new ApiError(response.status,String(data.code||'API_ERROR'),String(data.error||`HTTP ${response.status}`),data.details)
  return data as T
}
export async function getSession(){
  const s=await request<AdminSession|GuestSession>('/api/admin/auth/session')
  if('authenticated' in s)throw new ApiError(401,'AUTH_REQUIRED','Требуется вход в Admin Platform.',{demo:s.demo===true,invitations:s.invitations===true})
  csrf=s.csrfToken
  return s
}
export async function login(email:string,password:string){const s=await request<AdminSession>('/api/admin/auth/login',{method:'POST',body:JSON.stringify({email,password})});csrf=s.csrfToken;return s}
export async function logout(){await request('/api/admin/auth/logout',{method:'POST'});csrf=''}
export async function acceptInvitation(body:unknown){const s=await request<AdminSession&{draftId:string|null;companyId:string;role:string}>('/api/admin/onboarding/invitations/accept',{method:'POST',body:JSON.stringify(body)});csrf=s.csrfToken;return s}
export const apiGet=<T,>(path:string)=>request<T>(path)
export const apiPost=<T,>(path:string,body:unknown)=>request<T>(path,{method:'POST',body:JSON.stringify(body)})
export const apiPut=<T,>(path:string,body:unknown)=>request<T>(path,{method:'PUT',body:JSON.stringify(body)})
export const apiDelete=<T,>(path:string)=>request<T>(path,{method:'DELETE'})
export const isAuthError=(e:unknown)=>e instanceof ApiError&&e.status===401
export const makeIdempotencyKey=(prefix:string)=>`${prefix}:${Date.now()}:${crypto.randomUUID()}`
