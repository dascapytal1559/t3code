// Fork: route keys a card stack shows without a push animation, as a tab bar switches to a page.
const inPlaceRouteKeys = new Set<string>();

export function showRouteInPlace(key: string) {
  inPlaceRouteKeys.add(key);
}

export function routeShowsInPlace(key: string) {
  return inPlaceRouteKeys.has(key);
}
