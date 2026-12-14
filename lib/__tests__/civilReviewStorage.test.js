import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { reportingTestDb } from "./reportingTestDb.js";
import { civilReviewQueue } from "../civilReview.js";
import {
  civilStore,
  insertWithCivilReview,
  ensureCivilReviews,
} from "../civilReviewStorage.js";
import { readFile, writeFile } from "node:fs/promises";
const db = reportingTestDb("civil_storage");
(db ? describe : describe.skip)(
  "durable enrollment in an isolated PostgreSQL schema",
  () => {
    const p = { id: "new", createdAt: "2026-12-14", projectName: "New" };
    const args = [p.id, p.projectName, "New", p];
    beforeAll(async () => {
      await db.setup();
      await db.pool.query(
        "CREATE TABLE projects(id text PRIMARY KEY,name text,status text,data jsonb,archived boolean DEFAULT false)",
      );
      await db.pool.query("INSERT INTO projects(id,data) VALUES ('old',$1)", [
        { ...p, id: "old" },
      ]);
      await ensureCivilReviews(db.pool);
    });
    afterAll(() => db.close());
    it("has zero backfill and rolls back both records on failure", async () => {
      const store = civilStore(db.pool, {});
      expect(await store.list()).toEqual([]);
      await expect(
        db.pool.query(insertWithCivilReview, ["old", ...args.slice(1)]),
      ).rejects.toMatchObject({ code: "23505" });
      await expect(
        db.pool.query(insertWithCivilReview, [
          "bad",
          "Bad",
          "New",
          { id: "bad" },
        ]),
      ).rejects.toMatchObject({ code: "23502" });
      expect((await db.pool.query("SELECT id FROM projects")).rows).toEqual([
        { id: "old" },
      ]);
      expect(await store.list()).toEqual([]);
    });
    it("survives a restart after commit, a restart after upload and a crash before report publication", async () => {
      const files = new Map();
      const objects = {
        async put(k, f) {
          if (!files.has(k)) files.set(k, await readFile(f));
        },
        async read(k) {
          return [files.get(k)];
        },
      };
      const read = async () =>
        (
          await db.pool.query(
            "SELECT data,xmin::text FROM projects ORDER BY id",
          )
        ).rows;
      await db.pool.query(insertWithCivilReview, args);
      const before = await read();
      const store = civilStore(db.pool, objects);
      expect(await store.list()).toEqual(["new"]);
      expect(await store.get("old")).toBeUndefined();
      const start = () =>
        civilReviewQueue({
          store: civilStore(db.pool, objects),
          build: async ({ output }) =>
            writeFile(output, "review", { flag: "wx" }),
        });
      await start().supply("new", [Buffer.from("%PDF-1.6 test")]);
      const partial = civilReviewQueue({
        store: {
          ...store,
          finish: async () => {
            throw Error("restart");
          },
        },
        build: async ({ output }) =>
          writeFile(output, "review", { flag: "wx" }),
      });
      await partial.tick();
      expect(await store.list()).toEqual(["new"]);
      await start().tick();
      expect(await store.list()).toEqual([]);
      const ready = await start().status("new");
      expect(ready.state).toBe("ready");
      expect(await start().status("new", ready.version)).toEqual({
        html: "review",
      });
      expect(files.size).toBe(2);
      expect(await read()).toEqual(before);
      await db.pool.query(
        "UPDATE projects SET data=data || $1 WHERE id='new'",
        [{ projectAddress: "staff edit" }],
      );
      expect(await store.list()).toEqual(["new"]);
      expect(await start().status("new", ready.version)).toBeNull();
      await db.pool.query("UPDATE projects SET archived=true WHERE id='new'");
      expect(await start().status("new")).toBeNull();
      expect(await store.list()).toEqual([]);
    });
  },
);
