export interface MatchLocation {route:string;origin:string}
const historyRoutes=new Set(['/matches','/matches/personal','/matches/group'])
export function matchSessionId(route:string) {return /^\/session\/([a-f0-9-]{36})$/i.exec(route)?.[1]??''}
export function matchLobbyId(route: string) {
 return /^\/play\/night\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.exec(route)?.[1].toLowerCase() ?? ''
}
export function matchInviteToken(route: string) { return /^\/join\/([a-f0-9]{64})$/.exec(route)?.[1] ?? '' }
export function matchLobbyPath(id: string) { return `/play/night/${id}` }
/** Route-only context; never changes the loaded match or submits a scoring action. */
export function nextMatchLocation(previous:MatchLocation,route:string):MatchLocation {
 return {route,origin:matchSessionId(route)&&!matchSessionId(previous.route)?previous.route:previous.origin}
}
export function historyReturnPath(origin:string) {return historyRoutes.has(origin)||origin==='/account/replays'?origin:'/matches'}
export function activeNavigation(route:string,status?:string,origin='/matches') {
 if(matchSessionId(route))return status==='active'?'/play':status==='finalized'||historyRoutes.has(origin)?'/matches':'/play'
 if(matchLobbyId(route)||matchInviteToken(route))return '/play'
 if(route==='/account/replays')return '/account'
 if(route==='/standings'||route.startsWith('/stats'))return '/stats'
 if(route.startsWith('/matches'))return '/matches'
 if(['/setup','/new-group','/group-settings'].includes(route))return '/play'
 return route
}
