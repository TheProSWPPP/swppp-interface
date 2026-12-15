import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { reportingTestDb } from "./reportingTestDb.js";
import {
  createDropboxBridgeClient, folderIdentitySchema, legacyFolderKey, resolveProjectFolder, rememberGeneratedFolder, registerProjectDocumentRoutes,
} from "../projectDocuments.js";

const original = "/Working Customer SWPPP/#1 New Job Orders/Long name";
const current = "/Working Customer SWPPP/#1 New Job Orders/Short & new";
const link = path => "https://www.dropbox.com/home" + path.split("/").map(encodeURIComponent).join("/");
const project = Object.freeze({id: "test", status: "Generated", folderLink: link(original), plansUploaded: true});
const folder = { tag: "folder", id: "id:original1234", pathDisplay: current };
const pdf = { tag: "file", id: "file", name: "Short JO Prep Automated.pdf", rev: "new", pathDisplay: current + "/Short JO Prep Automated.pdf" };
const row = {data: project, folder_id: folder.id, original_path: original};

function harness(item, record = row) {
  const routes = new Map();
  const app = {get: (key, fn) => routes.set(key,fn), post: (key, fn) => routes.set(key,fn)};
  const pool = { query: vi.fn(async () => ({rows:[record]})) };
  const bridgeClient = {
    configured: () => true,
    folderMetadata: vi.fn(async () => item),
    listFolder: vi.fn(async () => [pdf, {...pdf,name:"other.pdf",pathDisplay:original+"/other.pdf"}]),
    downloadPdf: vi.fn(async () => ({file:pdf,buffer:Buffer.from("pdf")})),
    uploadPdf: vi.fn(),
  };
  const updateProject = vi.fn();
  registerProjectDocumentRoutes(app, {pool, bridgeClient, updateProject});
  async function request(suffix = "", name = pdf.name) {
    const res = {
      statusCode:200, status(v){this.statusCode=v;return this;},
      setHeader(){}, send(v){this.body=v;}, json(v){this.body=v;},
    };
    await routes.get("/api/projects/:id/documents"+suffix)({
      params:{id:project.id},query:{file:name},body:{file:name,baseRev:"old",fileId:pdf.id,fields:{customer:"x"}},
    },res);
    return res;
  }
  return {request, bridgeClient, updateProject};
}

describe("Dropbox identity", () => {
  it("uses the original ID for listings, links and downloads even when the old path is reused", async () => {
    const {request,bridgeClient,updateProject} = harness(folder);
    const {body} = await request();
    expect(body.folderUrl).toBe(link(current));
    expect(body.files).toMatchObject([{name:pdf.name,documentKey:"job_order"}]);
    const doc = await PDFDocument.create();
    doc.addPage();
    const buffer = Buffer.from(await doc.save());
    bridgeClient.downloadPdf.mockResolvedValue({file:pdf,buffer});
    expect((await request("/raw")).body).toEqual(buffer);
    expect((await request("/raw","other.pdf")).statusCode).toBe(404);
    expect(bridgeClient.folderMetadata).toHaveBeenCalledWith({itemId:folder.id});
    expect(bridgeClient.listFolder.mock.calls.every(([path])=>path===current)).toBe(true);
    expect(bridgeClient.downloadPdf).toHaveBeenCalledExactlyOnceWith(pdf.pathDisplay,{expectedRev:"new"});
    expect(bridgeClient.uploadPdf).not.toHaveBeenCalled();
    expect(updateProject).not.toHaveBeenCalled();
  });
  it.each([null, {...folder,id:"id:replacement"}, {...folder,tag:"file"},
    {...folder,pathDisplay:"/Other/Directory"}, {...folder,pathDisplay:current+"/../Other"},
    {...folder,pathDisplay:"/Working Customer SWPPP/"}])("fails closed for invalid identities %j",async item=>{
    const {request,bridgeClient}=harness(item);
    expect((await request()).body.code).toBe("folder_not_found");
    expect((await request("/save")).statusCode).toBe(404);
    expect(bridgeClient.listFolder).not.toHaveBeenCalled();
    expect(bridgeClient.uploadPdf).not.toHaveBeenCalled();
  });
  it("withholds every operation until a changed folder link is verified",async()=>{
    const {request,bridgeClient}=harness(folder,{...row,original_path:current});
    for (const suffix of ["","/inspect","/raw","/page","/save"]) expect((await request(suffix)).statusCode).toBe(404);
    expect(bridgeClient.folderMetadata).not.toHaveBeenCalled();
    expect(bridgeClient.listFolder).not.toHaveBeenCalled();
    expect(bridgeClient.uploadPdf).not.toHaveBeenCalled();
  });
  it("distinguishes a missing folder from a bridge outage", async()=>{
    const client=createDropboxBridgeClient({webhookUrl:"https://test.invalid", secret:"test",
      fetchImpl:vi.fn().mockResolvedValueOnce(new Response('{"error":"path/not_found/"}',{status:404}))
        .mockResolvedValueOnce(new Response("offline",{status:502}))});
    await expect(client.listFolder(original)).rejects.toMatchObject({code:"folder_not_found"});
    await expect(client.folderMetadata({itemId:folder.id})).rejects.toMatchObject({status:502});
  });
});

describe("renamed and shared Dropbox folders", () => {
  const legacy = { ...row, data: { ...project, projectName: "Staff renamed the order", folderLink: "https://www.dropbox.com/home" + original } };
  const shared = { ...legacy, file_id: "id:onejoborder123" };

  it("uses the previously confirmed folder even when both the order title and folder changed", async () => {
    const { request, bridgeClient } = harness(folder, legacy);
    const { body } = await request();
    expect(body.folderUrl).toBe(link(current));
    expect(body.files.map(x => x.name)).toEqual([pdf.name]);
    expect(bridgeClient.folderMetadata).toHaveBeenCalledWith({ itemId: folder.id });
  });

  it("does not grant folder access from an unverified legacy link", async () => {
    const { request, bridgeClient } = harness(folder, { data: legacy.data });
    expect((await request()).statusCode).toBe(404);
    expect(bridgeClient.listFolder).not.toHaveBeenCalled();
    for (const suffix of ["/../Elsewhere", "/%2e%2e/", "/./other", "?folder=other", "//private"]) {
      expect(legacyFolderKey(legacy.data.folderLink + suffix)).toBeNull();
    }
    expect(legacyFolderKey(legacy.data.folderLink.replace("www.dropbox.com", "example.org"))).toBeNull();
  });

  it("tolerates Dropbox parent capitalization without accepting siblings", async () => {
    const { request } = harness({ ...folder, pathDisplay: current.replace("Short", "SHORT") });
    expect((await request()).body.files.map(x => x.id)).toEqual([pdf.id]);
  });

  it("allows only the matched job PDF in a shared folder and prevents writes", async () => {
    const { request, bridgeClient, updateProject } = harness(folder, shared);
    const name = "Edited name.pdf";
    const job = { ...pdf, id: shared.file_id, name, pathDisplay: current + "/" + name };
    bridgeClient.listFolder.mockResolvedValue([pdf, job]);
    const doc = await PDFDocument.create();
    doc.addPage();
    const buffer = Buffer.from(await doc.save());
    bridgeClient.downloadPdf.mockResolvedValue({file:job,buffer});
    const listing = (await request()).body;
    expect(listing).toMatchObject({ restricted: true, folderUrl: null });
    expect(listing.files).toMatchObject([{ id: job.id, editableCandidate: false, documentKey: "job_order" }]);
    expect((await request("/raw", name)).body).toEqual(buffer);
    expect((await request("/raw", pdf.name)).statusCode).toBe(404);
    expect((await request("/save", name)).statusCode).toBe(403);
    expect(bridgeClient.uploadPdf).not.toHaveBeenCalled();
    expect(updateProject).not.toHaveBeenCalled();
  });

  it("never substitutes a same-named replacement for a known PDF", async () => {
    const { request, bridgeClient } = harness(folder, shared);
    expect((await request()).statusCode).toBe(404);
    bridgeClient.listFolder.mockResolvedValue([{ ...pdf, id: shared.file_id }]);
    for (const route of ["/raw", "/inspect", "/page"]) expect((await request(route)).statusCode).toBe(409);
  });
});

const db = reportingTestDb("folder_identity");
describe.skipIf(!db)("folder receipt storage",()=>{
  beforeAll(async()=>{
    await db.setup();
    await db.pool.query("CREATE TABLE projects(id TEXT PRIMARY KEY, data JSONB, archived BOOLEAN DEFAULT FALSE)");
    await db.pool.query(folderIdentitySchema);
    await db.pool.query("INSERT INTO projects(id,data) VALUES ($1,$2)",[project.id,project]);
  });
  afterAll(async()=>db.close());
  it("is insert-only, rejects a stale link, and leaves the verified order unchanged", async()=>{
    const bridge={configured:()=>true,folderMetadata:vi.fn(async ({folderPath})=>({...folder,pathDisplay:folderPath}))};
    await rememberGeneratedFolder(db.pool,bridge,{...project,folderLink:link(current)});
    expect((await db.pool.query("SELECT * FROM project_dropbox_folders")).rows).toHaveLength(0);
    await rememberGeneratedFolder(db.pool,bridge,project);
    bridge.folderMetadata.mockResolvedValueOnce({...folder,pathDisplay:original,id:"id:replacement"});
    await rememberGeneratedFolder(db.pool,bridge,project);
    expect((await db.pool.query("SELECT * FROM project_dropbox_folders")).rows).toMatchObject([
      {project_id:project.id,original_path:original,folder_id:folder.id},
    ]);
    expect((await db.pool.query("SELECT data FROM projects")).rows).toEqual([{data:project}]);
  });

  it("uses the current folder ID for drawings and holds both orders on a collision", async()=>{
    const first = {...project,id:"one",folderLink:link(current)};
    const second = {...first,id:"two"};
    for (const p of [first,second]) await db.pool.query("INSERT INTO projects(id,data) VALUES ($1,$2)",[p.id,p]);
    const item = {...folder,id:"id:clashing12345"};
    const bridge = {configured:()=>true,folderMetadata:vi.fn(async()=>item)};
    expect(await rememberGeneratedFolder(db.pool,bridge,first)).toBe(true);
    bridge.folderMetadata.mockResolvedValueOnce({...item,pathDisplay:original});
    const options = {forPlans:true,expectedLink:first.folderLink};
    expect((await resolveProjectFolder(db.pool,bridge,first.id,options)).folderPath).toBe(original);
    expect(await resolveProjectFolder(db.pool,bridge,second.id,options)).toBeNull();
    expect(await rememberGeneratedFolder(db.pool,bridge,second)).toBe(false);
    for(const p of [first,second]){
      await expect(resolveProjectFolder(db.pool,bridge,p.id)).rejects.toMatchObject({status:404});
      expect(await resolveProjectFolder(db.pool,bridge,p.id,options)).toBeNull();
      expect((await db.pool.query("SELECT data FROM projects WHERE id=$1",[p.id])).rows[0].data).toEqual(p);
    }
  });
  it("never promotes a single-file grant to a full folder",async()=>{
    const p={...project,id:"limited"};
    await db.pool.query("INSERT INTO projects(id,data) VALUES ($1,$2)",[p.id,p]);
    const item={...folder,id:"id:limited12345",pathDisplay:original};
    await db.pool.query("INSERT INTO project_dropbox_job_previews VALUES ($1,$2,$3,$4)",[p.id,original,item.id,"id:onejoborder123"]);
    const bridge={configured:()=>true,folderMetadata:async()=>item};
    expect(await rememberGeneratedFolder(db.pool,bridge,p)).toBe(false);
    expect(await resolveProjectFolder(db.pool,bridge,p.id,{forPlans:true,expectedLink:p.folderLink})).toBeNull();
    expect((await resolveProjectFolder(db.pool,bridge,p.id)).restricted).toBe(true);
  });
});
