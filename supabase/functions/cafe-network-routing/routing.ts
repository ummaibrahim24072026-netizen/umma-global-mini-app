// UMMA network routing: deterministic, side-effect-free branch selection.
// Coordinates are [latitude, longitude]; no customer coordinates are persisted.
export type Point = { latitude: number; longitude: number };
export type Branch = {
  id: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  zone: unknown;
  active: boolean;
  staffed: boolean;
  stockReady: boolean;
  acceptsDelivery: boolean;
  acceptsPickup: boolean;
};
export type Mode = 'browse' | 'delivery' | 'pickup';
export function validPoint(p: unknown): p is Point {
  if (!p || typeof p !== 'object') return false;
  const { latitude, longitude } = p as Point;
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}
function pointOf(branch: Branch): Point | null {
  const point = { latitude: branch.latitude, longitude: branch.longitude };
  return validPoint(point) ? point : null;
}
export function distanceMeters(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const x = Math.sin((b.latitude-a.latitude)*rad/2) ** 2
    + Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin((b.longitude-a.longitude)*rad/2) ** 2;
  return 6371000*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,x))));
}
export function zoneContains(zone: unknown, p: Point): boolean {
  if (!validPoint(p) || !Array.isArray(zone) || zone.length < 3 || zone.length > 2000) return false;
  if (!zone.every(v=>Array.isArray(v)&&v.length===2&&validPoint({latitude:v[0],longitude:v[1]}))) return false;
  let inside = false;
  for(let i=0,j=zone.length-1;i<zone.length;j=i++){
    const [ay,ax]=zone[j], [by,bx]=zone[i], {latitude:y,longitude:x}=p;
    const cross=(x-ax)*(by-ay)-(y-ay)*(bx-ax);
    if(Math.abs(cross)<=1e-10&&x>=Math.min(ax,bx)-1e-10&&x<=Math.max(ax,bx)+1e-10
      &&y>=Math.min(ay,by)-1e-10&&y<=Math.max(ay,by)+1e-10)return true;
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
  }
  return inside;
}
export function available(branch: Branch): boolean {
  return branch.active === true && branch.staffed === true && branch.stockReady === true
    && Boolean(branch.id && branch.name && branch.address?.trim()) && pointOf(branch) !== null;
}
const can = (b: Branch, mode: Mode) => available(b) &&
  (mode==='delivery'?b.acceptsDelivery:mode==='pickup'?b.acceptsPickup:b.acceptsPickup||b.acceptsDelivery);
export function publicBranch(b: Branch) {
  return {id:b.id,name:b.name,address:b.address,latitude:b.latitude,longitude:b.longitude,
    acceptsDelivery:b.acceptsDelivery,acceptsPickup:b.acceptsPickup};
}
export function selectBranch(branches: Branch[], options: {mode:Mode; point?:Point|null; requestedId?:string|null}) {
  const {mode,point,requestedId}=options;
  const candidates=branches.filter(b=>can(b,mode));
  if(!candidates.length)return {status:'NO_ACTIVE_BRANCH' as const,branch:null};
  if(mode==='pickup'&&requestedId){
    const selected=candidates.find(b=>b.id===requestedId);
    return selected?{status:'SELECTED' as const,branch:publicBranch(selected),distanceMeters:null}:
      {status:'BRANCH_UNAVAILABLE' as const,branch:null};
  }
  if(!validPoint(point))return {status:'ADDRESS_REQUIRED' as const,branch:null};
  // Delivery must be within a declared service polygon. Do not silently fall back to a distant point.
  const covered=candidates.filter(b=>b.acceptsDelivery&&zoneContains(b.zone,point));
  const allowed=mode==='delivery'?covered:mode==='browse'?(covered.length?covered:candidates.filter(b=>b.acceptsPickup)):candidates;
  if(!allowed.length)return {status:'OUTSIDE_DELIVERY_ZONE' as const,branch:null};
  const ranked=allowed.map(branch=>({branch,meters:distanceMeters(point,pointOf(branch)!)}))
    .sort((a,b)=>a.meters-b.meters||(a.branch.id<b.branch.id?-1:a.branch.id>b.branch.id?1:0));
  return {status:'SELECTED' as const,branch:publicBranch(ranked[0].branch),distanceMeters:Math.round(ranked[0].meters),basis:mode==='delivery'||mode==='browse'&&covered.length?'delivery_zone':'nearby_pickup'};
}
