import type {Project} from '../data';
import {sameCounty} from '../../lib/orderChecks.js';
import {sitePoint,type SitePoint} from '../siteMap';

// 0.7 km, because latitude and longitude can be saved one after the other: together that is about 1 km.
export function siteMoved([lat,lon]:SitePoint,[nextLat,nextLon]:SitePoint){
  const north=(nextLat-lat)*111.32;
  const east=(nextLon-lon)*111.32*Math.cos(lat*Math.PI/180);
  return Math.hypot(north,east)>0.7;
}

// Documents read plain signed numbers, so 33° N and 97° W are saved as 33 and -97.
function plainCoordinates(order:Project):Project{
  const site=sitePoint(order.latitude,order.longitude);
  if(!site||!/[^\d.+-]/.test(`${order.latitude}${order.longitude}`))return order;
  return {...order,latitude:String(site[0]),longitude:String(site[1])};
}

// The saved county and its code belong to the saved coordinates, and the code belongs to that county.
// Blank is safe: the order asks for the county, and document generation looks it up from the coordinates.
export function countyFollowsSite(saved:Project,edited:Project):Project{
  const next=plainCoordinates(edited);
  if(!sameCounty(saved.county,next.county)){
    return next.countyFips&&next.countyFips===saved.countyFips?{...next,countyFips:''}:next;
  }
  const from=sitePoint(saved.latitude,saved.longitude);
  const to=sitePoint(next.latitude,next.longitude);
  if(!from||to&&!siteMoved(from,to)||!next.county&&!next.countyFips)return next;
  return {...next,county:'',countyFips:''};
}
