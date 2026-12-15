import {describe, it, expect} from "vitest";
import {generationPayload} from "../documentValues.js";
import {mergeProjectPatch} from "../projectGenerationResults.js";
import {verificationSnapshot} from "../planVerification.js";

const approved = {id:"x", status:"Pending Review", projectAddress:"Site A", plansUploaded:true, county:"Green", isIndustrial:false};
const status = "Approved for Generation";
describe("site sign-off under the project lock", () => {
  it.each(["county","projectAddress","civilDrawingsLink","city","latitude","longitude","state","folderLink"])("invalidates verification after %s changes", key => {
    const next = mergeProjectPatch(approved, {[key]:"changed"}, {[key]:approved[key]??null});
    expect(next.plansUploaded).toBe(false);
    expect(() => mergeProjectPatch(next,{status},verificationSnapshot(approved))).toThrow();
    expect(() => mergeProjectPatch(next,{plansUploaded:true},verificationSnapshot(approved))).toThrow();
    expect(approved.plansUploaded).toBe(true);
  });
  it("rejects a stale approval even if another tab already rechecked the new plans",()=>{
    expect(()=>mergeProjectPatch({...approved,county:"Blue"},{status},verificationSnapshot(approved))).toThrow();
    expect(()=>mergeProjectPatch({...approved,plansUploaded:false},{status},{status:approved.status})).toThrow();
    expect(()=>mergeProjectPatch(approved,{status,county:"Blue"},verificationSnapshot(approved))).toThrow();
    expect(()=>mergeProjectPatch(approved,{status})).toThrow();
  });
  it("allows explicit signoff, then approval, and keeps unrelated staff data",()=>{
    const draft = {...approved, plansUploaded:false};
    const verified = mergeProjectPatch(draft,{plansUploaded:true},verificationSnapshot(draft));
    expect(mergeProjectPatch({...verified,phone:"updated"},{status},verificationSnapshot(verified))).toMatchObject({status,phone:"updated"});
    expect(mergeProjectPatch({...draft,isIndustrial:true},{status:"Manual Processing"}).status).toBe("Manual Processing");
  });
  it("does not invalidate signoff when generation returns its initial output folder",()=>{
    const next = mergeProjectPatch({...approved,status},{status:"Generated",folderLink:"folder"},{status,folderLink:null});
    expect(next.plansUploaded).toBe(true);
    expect(mergeProjectPatch(next,{folderLink:"other"}).plansUploaded).toBe(false);
  });
});
describe("document dispatch",()=>{
  it("keeps lookup metadata and the original order intact while removing legacy staff instructions",()=>{
    const source=Object.freeze({
      waterway:"[VERIFY RECEIVING WATER] River (TX-0409_02) Y (nearest EPA-assessed water downstream; staff must confirm the receiving water)",
      ms4Operator:"[VERIFY MS4] City of Example (operator and jurisdiction require staff verification)",
      endangeredSpecies:"[VERIFY SCOPE] Example bat",
      environmentLookupStatus:{ms4:"inferred"},environmentLookupNotes:{ms4:"Check jurisdiction"}
    });
    const copy=generationPayload(source);
    expect(copy).toEqual({...source,waterway:"River (TX-0409_02) Y",ms4Operator:"City of Example",endangeredSpecies:"Example bat"});
    expect(generationPayload(copy)).toEqual(copy);
    expect(source.waterway).toContain("[VERIFY");
  });
});

it("keeps all MS4 review variants out of the outbound document values",()=>{
  for(const ms4Operator of ["[Verify MC4] City","VERIFY MS4: City","City [verify MS4]","[ VERIFY MS4 ] City (inferred)"]) {
    const source=Object.freeze({ms4Operator,environmentLookupStatus:{ms4:"inferred"}});
    expect(generationPayload(source)).toEqual({...source,ms4Operator:"City"});
  }
});
