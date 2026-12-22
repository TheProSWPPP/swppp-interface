import type {SitePoint} from '../siteMap';

// Fine-tuning a pin keeps the county. A move of more than about 1 km can cross a county line.
export function siteMoved([lat,lon]:SitePoint,[nextLat,nextLon]:SitePoint){
  const north=(nextLat-lat)*111.32;
  const east=(nextLon-lon)*111.32*Math.cos(lat*Math.PI/180);
  return Math.hypot(north,east)>1;
}
