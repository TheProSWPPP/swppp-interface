import { describe, it, expect, vi } from "vitest";
import { PDFDocument, PDFName, degrees } from "pdf-lib";
import {
  dropboxFolderPathFromUrl,
  classifyDropboxFile,
  inspectPdfDocument,
  applyPdfFieldEdits,
  jobOrderPreviewBuffer,
  buildOrderSyncPatch,
  renderPdfPagePng,
  registerProjectDocumentRoutes,
} from "../projectDocuments.js";

async function makeTestJobOrderPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.92, 841.92]);
  const form = doc.getForm();
  const customer = form.createTextField("customer");
  customer.setText("Hendrix & ARP");
  customer.addToPage(page, { x: 140, y: 720, width: 400, height: 18 });

  const area = form.createTextField("areaDisturbed");
  area.setText("0.6 AC");
  area.addToPage(page, { x: 140, y: 420, width: 400, height: 18 });

  const ms4 = form.createTextField("ms4Operator");
  ms4.setText("");
  ms4.addToPage(page, { x: 140, y: 250, width: 400, height: 18 });

  const desc = form.createTextField("projectDescription");
  desc.enableMultiline();
  desc.setText("Rich text description");
  desc.enableRichFormatting();
  desc.addToPage(page, { x: 140, y: 360, width: 400, height: 36 });

  return Buffer.from(await doc.save({ updateFieldAppearances: false }));
}

describe("dropboxFolderPathFromUrl", () => {
  it("decodes valid ProSWPPP Dropbox home folder URLs", () => {
    expect(
      dropboxFolderPathFromUrl(
        "https://www.dropbox.com/home/Working%20Customer%20SWPPP/%231%20New%20Job%20Orders/Gregg%20County",
      ),
    ).toBe("/Working Customer SWPPP/#1 New Job Orders/Gregg County");
  });

  it("rejects traversal, bare root, external roots, and non-Dropbox hosts", () => {
    expect(dropboxFolderPathFromUrl("https://www.dropbox.com/home/Working%20Customer%20SWPPP/")).toBeNull();
    expect(dropboxFolderPathFromUrl("https://www.dropbox.com/home/Working%20Customer%20SWPPP/../Private")).toBeNull();
    expect(dropboxFolderPathFromUrl("https://www.dropbox.com/home/OtherFolder/Job")).toBeNull();
    expect(dropboxFolderPathFromUrl("https://evil.example/home/Working%20Customer%20SWPPP/Job")).toBeNull();
    expect(dropboxFolderPathFromUrl("")).toBeNull();
  });
});

describe("classifyDropboxFile", () => {
  it("classifies real ProSWPPP filenames accurately", () => {
    expect(classifyDropboxFile("Gregg County JO Prep Automated.pdf")).toBe("job_order");
    expect(classifyDropboxFile("Gregg County CSN.pdf")).toBe("site_notice");
    expect(classifyDropboxFile("Gregg County CL.pdf")).toBe("cover_letter");
    expect(classifyDropboxFile("Gregg County SWPPP.pdf")).toBe("swppp");
    expect(classifyDropboxFile("Gregg County CL.doc")).toBe("non_pdf");
  });
});

describe("inspectPdfDocument & applyPdfFieldEdits", () => {
  it("extracts exact field coordinates and marks rich-text fields non-editable", async () => {
    const pdf = await makeTestJobOrderPdf();
    const info = await inspectPdfDocument(pdf, { allowEdit: true });
    expect(info.pageCount).toBe(1);
    expect(info.editable).toBe(true);
    expect(info.fields).toHaveLength(4);
    const area = info.fields.find((f) => f.name === "areaDisturbed");
    expect(area.value).toBe("0.6 AC");
    expect(area.editable).toBe(true);
    expect(area.leftPct).toBeGreaterThan(20);
    const desc = info.fields.find((f) => f.name === "projectDescription");
    expect(desc.richText).toBe(true);
    expect(desc.editable).toBe(false);
  });

  it("updates only modified plain-text fields and preserves rich-text and untouched fields", async () => {
    const pdf = await makeTestJobOrderPdf();
    const { buffer, applied } = await applyPdfFieldEdits(pdf, {
      areaDisturbed: "4.2 AC",
      ms4Operator: "City of Longview",
    });
    expect(applied).toEqual({ areaDisturbed: "4.2 AC", ms4Operator: "City of Longview" });

    const reopened = await inspectPdfDocument(buffer, { allowEdit: true });
    expect(reopened.fields.find((f) => f.name === "areaDisturbed").value).toBe("4.2 AC");
    expect(reopened.fields.find((f) => f.name === "ms4Operator").value).toBe("City of Longview");
    expect(reopened.fields.find((f) => f.name === "customer").value).toBe("Hendrix & ARP");
    expect(reopened.fields.find((f) => f.name === "projectDescription").value).toBe("Rich text description");
  });

  it("rejects edits to rich-text or unknown fields", async () => {
    const pdf = await makeTestJobOrderPdf();
    await expect(applyPdfFieldEdits(pdf, { projectDescription: "overwrite" })).rejects.toMatchObject({ status: 400 });
    await expect(applyPdfFieldEdits(pdf, { doesNotExist: "x" })).rejects.toMatchObject({ status: 400 });
  });

  it("resolves multi-page widgets even when optional /P reference is absent", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.92, 841.92]);
    const page2 = doc.addPage([595.92, 841.92]);
    const form = doc.getForm();
    const f = form.createTextField("pageTwoField");
    f.setText("On page 2");
    f.addToPage(page2, { x: 100, y: 700, width: 200, height: 20 });
    // Explicitly strip optional /P widget reference
    f.acroField.getWidgets()[0].dict.delete(PDFName.of("P"));
    const buf = Buffer.from(await doc.save({ updateFieldAppearances: false }));
    const info = await inspectPdfDocument(buf, { allowEdit: true });
    expect(info.fields[0].pageIndex).toBe(1);
    expect(info.fields[0].editable).toBe(true);
  });

  it("marks fields on rotated pages and XFA forms read-only", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595.92, 841.92]);
    page.setRotation(degrees(90));
    const form = doc.getForm();
    const f = form.createTextField("rotatedField");
    f.setText("Rotated");
    f.addToPage(page, { x: 100, y: 700, width: 200, height: 20 });
    const rotBuf = Buffer.from(await doc.save({ updateFieldAppearances: false }));
    const rotInfo = await inspectPdfDocument(rotBuf, { allowEdit: true });
    expect(rotInfo.editable).toBe(false);
    expect(rotInfo.fields[0].editable).toBe(false);

    // XFA marker
    const xfaDoc = await PDFDocument.create();
    xfaDoc.addPage([595.92, 841.92]);
    xfaDoc.getForm();
    const acro = xfaDoc.catalog.lookup(PDFName.of("AcroForm"));
    acro.set(PDFName.of("XFA"), xfaDoc.context.obj([]));
    const xfaBuf = Buffer.from(await xfaDoc.save({ updateFieldAppearances: false }));
    const xfaInfo = await inspectPdfDocument(xfaBuf, { allowEdit: true });
    expect(xfaInfo.hasXfa).toBe(true);
    expect(xfaInfo.editable).toBe(false);
  });

  it("rejects out-of-range page numbers before calling Ghostscript", async () => {
    const pdf = await makeTestJobOrderPdf();
    await expect(renderPdfPagePng(pdf, 0)).rejects.toMatchObject({ status: 400 });
    await expect(renderPdfPagePng(pdf, 5)).rejects.toMatchObject({ status: 400 });
  });
});

describe("buildOrderSyncPatch", () => {
  const pendingOrder = {
    id: "1",
    status: "Pending Review",
    plansUploaded: true,
    projectAddress: "Old Addr",
    ms4Operator: "Old MS4",
  };

  it("uses client expectations, locks status, and invalidates plansUploaded when projectAddress changes", () => {
    const spec = buildOrderSyncPatch({
      applied: { projectAddress: "New Addr", ms4Operator: "New MS4" },
      project: pendingOrder,
      orderExpectedValues: { status: "Pending Review", plansUploaded: true, projectAddress: "Old Addr", ms4Operator: "Old MS4" },
    });
    expect(spec.patch).toEqual({
      projectAddress: "New Addr",
      ms4Operator: "New MS4",
      status: "Pending Review",
      plansUploaded: false,
    });
    expect(spec.expected).toEqual({
      projectAddress: "Old Addr",
      ms4Operator: "Old MS4",
      status: "Pending Review",
      plansUploaded: true,
    });
    expect(spec.invalidatedVerification).toBe(true);
  });

  it("blocks syncing into approved, generated, or ready orders", () => {
    for (const status of ["Approved for Generation", "Generated", "Ready", "Complete", "Manual Processing"]) {
      expect(() =>
        buildOrderSyncPatch({
          applied: { ms4Operator: "New MS4" },
          project: { ...pendingOrder, status },
          orderExpectedValues: { status, ms4Operator: "Old MS4" },
        }),
      ).toThrow(/locked/i);
    }
  });

  it("rejects missing client expectations", () => {
    expect(() =>
      buildOrderSyncPatch({
        applied: { ms4Operator: "New MS4" },
        project: pendingOrder,
        orderExpectedValues: undefined,
      }),
    ).toThrow(/baseline expectations/i);
  });
});

describe("registerProjectDocumentRoutes concurrency and save safety", () => {
  function createAppHarness({ projectRow, bridgeClient, updateProject }) {
    const routes = new Map();
    const app = {
      get: (p, h) => routes.set(`GET ${p}`, h),
      post: (p, h) => routes.set(`POST ${p}`, h),
    };
    const pool = {
      query: vi.fn(async () => ({ rows: projectRow ? [{ data: projectRow, original_path: "/Working Customer SWPPP/Job", folder_id: "id:verified12345" }] : [] })),
    };
    bridgeClient.folderMetadata = async ({itemId}) => ({tag:"folder",id:itemId,pathDisplay:"/Working Customer SWPPP/Job"});
    registerProjectDocumentRoutes(app, { pool, bridgeClient, updateProject });
    return async (method, routePath, { params = {}, query = {}, body = {} } = {}) => {
      const handler = routes.get(`${method} ${routePath}`);
      let statusCode = 200;
      let jsonBody;
      const res = {
        status(c) { statusCode = c; return this; },
        json(b) { jsonBody = b; return this; },
        setHeader() {},
        send(b) { jsonBody = b; return this; },
      };
      await handler({ params, query, body }, res);
      return { statusCode, body: jsonBody };
    };
  }

  it("cleans legacy review text consistently without changing the saved order or source PDF", async () => {
    const marked = "[VERIFY MS4] City of Example (operator and jurisdiction require staff verification)";
    const {buffer} = await applyPdfFieldEdits(await makeTestJobOrderPdf(), {ms4Operator:marked});
    const original = Buffer.from(buffer);
    const file = {tag:"file", id:"a", name:"Job JO Prep Automated.pdf", pathDisplay:"/Working Customer SWPPP/Job/Job JO Prep Automated.pdf", rev:"one"};
    const projectRow = Object.freeze({id:"p",status:"Generated",folderLink:"https://www.dropbox.com/home/Working%20Customer%20SWPPP/Job"});
    const updateProject = vi.fn();
    const bridgeClient = {listFolder:async()=>[file], downloadPdf:async()=>({file,buffer}),
      uploadPdf:vi.fn(async()=>({file:{...file,rev:"two"}}))};
    const call=createAppHarness({projectRow,bridgeClient,updateProject});
    const params={id:"p"}, query={file:file.name};
    const get=path=>call("GET","/api/projects/:id/documents/"+path,{params,query});
    const save=(fields,extra={})=>call("POST","/api/projects/:id/documents/save",{params,body:{
      file:file.name,baseRev:"one",fileId:"a",fields,...extra,
    }});
    const ms4 = result => result.fields.find(f=>f.name==="ms4Operator");
    const inspected=(await get("inspect")).body;
    expect(ms4(inspected)).toMatchObject({value:"City of Example",reviewTextRemoved:true});
    const preview=await jobOrderPreviewBuffer(buffer);
    const display=await inspectPdfDocument(preview,{allowEdit:true});
    expect(display.fields.map(f=>f.value)).toEqual(inspected.fields.map(f=>f.value));
    expect(await jobOrderPreviewBuffer(preview)).toBe(preview);
    expect(ms4(await inspectPdfDocument((await get("raw")).body)).value).toBe("City of Example");
    for(const marker of ["[VERIFY MS4] City","[verify MC4] City","City [Verify MS4]","Verify MC4: City"]){
      expect((await save({ms4Operator:marker})).statusCode).toBe(400);
    }
    expect(buffer.equals(original)).toBe(true);
    const conflict=await save({customer:"Another"},{baseRev:"old"});
    expect(ms4(conflict.body.latest)).toEqual(ms4(inspected));
    expect((await save({ms4Operator:"City of Example"},{syncOnly:true,syncOrderFields:true})).statusCode).toBe(409);
    expect(bridgeClient.uploadPdf).not.toHaveBeenCalled();
    const unrelated = await save({customer:"Another"});
    expect(ms4(unrelated.body).value).toBe("City of Example");
    expect(ms4(await inspectPdfDocument(bridgeClient.uploadPdf.mock.calls[0][2])).value).toBe("City of Example");
    expect(buffer.equals(original)).toBe(true);
    const saved=await save({ms4Operator:"City of Example"});
    expect(ms4(saved.body).value).toBe("City of Example");
    expect(ms4(saved.body).reviewTextRemoved).toBeUndefined();
    expect(saved.body.appliedFields).toEqual(["ms4Operator"]);
    expect(updateProject).not.toHaveBeenCalled();
  });

  it("keeps implicit PDF cleanup out of a requested order sync", async () => {
    const {buffer} = await applyPdfFieldEdits(await makeTestJobOrderPdf(), {ms4Operator:"[VERIFY MS4] City"});
    const file = {tag:"file", id:"a", name:"Job JO Prep Automated.pdf", pathDisplay:"/Working Customer SWPPP/Job/Job JO Prep Automated.pdf",rev:"one"};
    const projectRow = {id:"p",status:"Pending Review",companyName:"Old",ms4Operator:"Staff value",folderLink:"https://www.dropbox.com/home/Working%20Customer%20SWPPP/Job"};
    const updateProject=vi.fn(async()=>({project:projectRow}));
    const bridgeClient = {listFolder:async()=>[file], downloadPdf:async()=>({file,buffer}),
      uploadPdf:vi.fn(async()=>({file:{...file,rev:"two"}}))};
    const call=createAppHarness({projectRow,bridgeClient,updateProject});
    const result=await call("POST","/api/projects/:id/documents/save",{params:{id:"p"},body:{
      file:file.name,baseRev:"one",fileId:file.id,fields:{customer:"New"},syncOrderFields:true,orderExpectedValues:projectRow,
    }});
    expect(result.body.orderSync.updatedFields).toEqual(["companyName"]);
    expect(updateProject.mock.calls[0][2]).not.toHaveProperty("ms4Operator");
    expect(result.body.fields.find(f=>f.name==="ms4Operator").value).toBe("City");
  });

  it("returns 409 conflict when Dropbox revision changed before save", async () => {
    const pdf = await makeTestJobOrderPdf();
    const bridgeClient = {
      configured: () => true,
      listFolder: vi.fn(async () => [
        { tag: "file", id: "id1", name: "Job JO Prep Automated.pdf", pathDisplay: "/Working Customer SWPPP/Job/Job JO Prep Automated.pdf", rev: "rev-newer-999", size: pdf.length },
      ]),
      downloadPdf: vi.fn(async () => ({
        file: { id: "id1", name: "Job JO Prep Automated.pdf", rev: "rev-newer-999", size: pdf.length },
        buffer: pdf,
      })),
      uploadPdf: vi.fn(),
    };
    const call = createAppHarness({
      projectRow: { id: "p1", status: "Pending Review", folderLink: "https://www.dropbox.com/home/Working%20Customer%20SWPPP/Job" },
      bridgeClient,
      updateProject: vi.fn(),
    });
    const res = await call("POST", "/api/projects/:id/documents/save", {
      params: { id: "p1" },
      body: { file: "Job JO Prep Automated.pdf", baseRev: "rev-old-111", fields: { areaDisturbed: "5 AC" } },
    });
    expect(res.statusCode).toBe(409);
    expect(res.body.conflict).toBe(true);
    expect(res.body.latest.file.rev).toBe("rev-newer-999");
    expect(bridgeClient.uploadPdf).not.toHaveBeenCalled();
  });

  it("returns 409 conflict on simultaneous Dropbox upload race and preserves Dropbox save when order sync conflicts", async () => {
    const pdf = await makeTestJobOrderPdf();
    const bridgeClient = {
      configured: () => true,
      listFolder: vi.fn(async () => [
        { tag: "file", id: "id1", name: "Job JO Prep Automated.pdf", pathDisplay: "/Working Customer SWPPP/Job/Job JO Prep Automated.pdf", rev: "rev-111111111", size: pdf.length },
      ]),
      downloadPdf: vi.fn(async () => ({
        file: { id: "id1", name: "Job JO Prep Automated.pdf", rev: "rev-111111111", size: pdf.length },
        buffer: pdf,
      })),
      uploadPdf: vi.fn(async () => ({ ok: true, file: { id: "id1", name: "Job JO Prep Automated.pdf", rev: "rev-222222222", size: pdf.length } })),
    };
    const updateProject = vi.fn(async () => {
      throw Object.assign(new Error("These fields changed since you opened the project"), { status: 409 });
    });
    const call = createAppHarness({
      projectRow: { id: "p1", status: "Pending Review", plansUploaded: true, ms4Operator: "Old MS4", folderLink: "https://www.dropbox.com/home/Working%20Customer%20SWPPP/Job" },
      bridgeClient,
      updateProject,
    });
    const res = await call("POST", "/api/projects/:id/documents/save", {
      params: { id: "p1" },
      body: {
        file: "Job JO Prep Automated.pdf",
        baseRev: "rev-111111111",
        fields: { ms4Operator: "New MS4" },
        syncOrderFields: true,
        orderExpectedValues: { status: "Pending Review", plansUploaded: true, ms4Operator: "Stale MS4" },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.savedToDropbox).toBe(true);
    expect(res.body.orderSync.attempted).toBe(true);
    expect(res.body.orderSync.ok).toBe(false);
    expect(res.body.orderSync.conflict).toBe(true);
  });

  it("retries a sync against the current saved PDF without uploading or trusting altered values",async()=>{
    const pdf = await makeTestJobOrderPdf();
    const file = { tag:"file", id:"a", name:"Job JO Prep Automated.pdf", pathDisplay:"/Working Customer SWPPP/Job/Job JO Prep Automated.pdf", rev:"one", size:pdf.length };
    const projectRow = {id:"p",status:"Pending Review",companyName:"Old",folderLink:"https://www.dropbox.com/home/Working%20Customer%20SWPPP/Job"};
    const bridgeClient = {listFolder:async()=>[file], downloadPdf:async()=>({file,buffer:pdf}),uploadPdf:vi.fn()};
    const updateProject=vi.fn(async()=>({project:projectRow}));
    const call=createAppHarness({projectRow,bridgeClient,updateProject});
    const save=(body)=>call("POST","/api/projects/:id/documents/save",{params:{id:"p"},body:{
      file:file.name,fileId:"a",baseRev:"one",syncOnly:true,syncOrderFields:true,fields:{customer:"Hendrix & ARP"},
      orderExpectedValues:projectRow,...body,
    }});
    expect((await save({fileId:"replaced"})).statusCode).toBe(409);
    expect((await save({baseRev:"old"})).statusCode).toBe(409);
    expect((await save({fields:{customer:"Different"}})).statusCode).toBe(409);
    expect((await save({fields:{ms4Operator:"[VERIFY MS4] Example"},syncOnly:false})).statusCode).toBe(400);
    expect(updateProject).not.toHaveBeenCalled();
    const result=await save({});
    expect(result.body).toMatchObject({savedToDropbox:false,orderSync:{ok:true}});
    expect(updateProject).toHaveBeenCalledOnce();
    expect(bridgeClient.uploadPdf).not.toHaveBeenCalled();
  });
});
