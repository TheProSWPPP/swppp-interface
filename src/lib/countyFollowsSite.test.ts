import {describe,expect,it} from 'vitest';
import type {Project} from '../data';
import {mergeConflictResolution} from '../projectPersistence';
import {prepareRetriggerSave,readRetriggerResult} from '../projectRetrigger';
import {countyFollowsSite,siteMoved} from './countyFollowsSite';

const saved={id:'p1',status:'Pending Review',latitude:'32',longitude:'-97',county:'Travis',countyFips:'48453',state:'Texas'} as Project;
const pair=(p:Project)=>[p.county,p.countyFips];

describe('countyFollowsSite',()=>{
 it('measures the distance on the ground',()=>{
  expect(siteMoved([32,-97],[32.005,-97.004])).toBe(false);
  expect(siteMoved([32,-97],[32.007,-97.008])).toBe(true);
  expect(siteMoved([64.8,-147.7],[64.8,-147.69])).toBe(false);
  expect(siteMoved([26,-98],[26,-97.99])).toBe(true);
 });
 it('removes the county and code when the site moves, in one save',()=>{
  expect(countyFollowsSite(saved,{...saved,latitude:'33'})).toEqual({...saved,latitude:'33',county:'',countyFips:''});
  expect(pair(countyFollowsSite(saved,{...saved,latitude:'33',county:'Travis County'}))).toEqual(['','']);
 });
 it('catches a move of 1 km saved as latitude first and longitude second',()=>{
  const first=countyFollowsSite(saved,{...saved,latitude:'32.007'});
  expect(pair(countyFollowsSite(first,{...first,longitude:'-97.008'}))).toEqual(['','']);
 });
 it('removes the county when the coordinates are no longer valid',()=>{
  expect(pair(countyFollowsSite(saved,{...saved,latitude:'32.x'}))).toEqual(['','']);
  expect(pair(countyFollowsSite(saved,{...saved,longitude:''}))).toEqual(['','']);
 });
 it('leaves small corrections, other edits and first coordinates alone',()=>{
  const near={...saved,latitude:'32.003'},noted={...saved,specialRequirements:'x'};
  expect(countyFollowsSite(saved,near)).toBe(near);
  expect(countyFollowsSite(saved,noted)).toBe(noted);
  const blank={...saved,latitude:'',longitude:''};
  expect(pair(countyFollowsSite(blank,saved))).toEqual(['Travis','48453']);
 });
 it('saves directional coordinates as plain numbers for the documents',()=>{
  expect(countyFollowsSite(saved,{...saved,latitude:'33° N',longitude:'97° W'})).toEqual({...saved,latitude:'33',county:'',countyFips:''});
  expect(countyFollowsSite(saved,{...saved,latitude:'32.001 N'})).toEqual({...saved,latitude:'32.001'});
 });
 it('keeps a county staff give the new site, without the old code',()=>{
  expect(pair(countyFollowsSite(saved,{...saved,latitude:'33',county:'Wise'}))).toEqual(['Wise','']);
 });
 it('drops the code when only the county changes, and keeps it for another spelling',()=>{
  expect(pair(countyFollowsSite(saved,{...saved,county:'Wise'}))).toEqual(['Wise','']);
  expect(pair(countyFollowsSite({...saved,county:''},{...saved,county:'Wise'}))).toEqual(['Wise','']);
  expect(pair(countyFollowsSite(saved,{...saved,county:'Travis County'}))).toEqual(['Travis County','48453']);
  expect(pair(countyFollowsSite(saved,{...saved,county:'Wise',countyFips:'48497'}))).toEqual(['Wise','48497']);
 });
 it('checks the move again after another tab changed the county',()=>{
  const {form,baseline}=mergeConflictResolution({...saved,latitude:'33'},saved,{...saved,county:'Travis County'},['county']);
  expect(pair(countyFollowsSite(baseline,form))).toEqual(['','']);
 });
});

describe('environmental refresh',()=>{
 const environmentLookupStatus={soil:'complete',county:'complete',coordinates:'complete',overall:'complete'};
 const refresh=(values:object,base=saved)=>{
  const result=readRetriggerResult({soilData:'Clay',...values,environmentLookupStatus,environmentLookupNotes:{}});
  const {submitted,provenance}=prepareRetriggerSave(base,base,base,result);
  return {provenance,order:provenance.countyFound?submitted:countyFollowsSite(base,submitted)};
 };
 const moved={latitude:'33',longitude:'-97'};
 it('takes the county and code together, also when the site moved within the county',()=>{
  expect(pair(refresh({county:'Wise County',countyFips:'48497',...moved}).order)).toEqual(['Wise County','48497']);
  expect(pair(refresh({county:'Travis County',countyFips:'48453',...moved}).order)).toEqual(['Travis County','48453']);
 });
 it('never joins a new code to an old name',()=>{
  const near=refresh({countyFips:'48497'});
  expect(pair(near.order)).toEqual(['Travis','48453']);
  expect(near.provenance.metadata.environmentLookupStatus.county).toBe('review-required');
  expect(pair(refresh({countyFips:'48497',...moved}).order)).toEqual(['','']);
  expect(pair(refresh({county:'Wise',...moved}).order)).toEqual(['','']);
 });
 it('ignores a county that came without its coordinates',()=>{
  const {order,provenance}=refresh({county:'Wise County',countyFips:'48497'});
  expect(order).toEqual({...saved,soilData:'Clay'});
  expect(provenance.metadata.environmentLookupStatus.county).toBe('review-required');
 });
});
