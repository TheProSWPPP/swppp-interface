import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

// A single PostgreSQL statement commits both records or neither. No historical scan.
export const insertWithCivilReview = `
  WITH inserted AS (
    INSERT INTO projects (id, name, status, data) VALUES ($1, $2, $3, $4)
    RETURNING id, data
  )
  INSERT INTO civil_review_jobs (project_id, created_at_value)
  SELECT id, data->>'createdAt' FROM inserted
`;

export async function ensureCivilReviews(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS civil_review_jobs (
      project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      created_at_value text NOT NULL,
      enrolled_at timestamptz NOT NULL DEFAULT now(),
      plan jsonb,
      ready_version text,
      checked_row text
    )
  `);
}

export function civilBucket(env) {
  if (
    !env.CIVIL_REVIEW_BUCKET ||
    !env.CIVIL_REVIEW_KEY ||
    !env.CIVIL_REVIEW_SECRET
  )
    throw Error("Civil review bucket settings missing");
  const s3 = new S3Client({
    endpoint: "https://t3.storageapi.dev",
    region: "auto",
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.CIVIL_REVIEW_KEY,
      secretAccessKey: env.CIVIL_REVIEW_SECRET,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    requestHandler: {
      connectionTimeout: 10000,
      requestTimeout: 120000,
      throwOnRequestTimeout: true,
    },
  });
  const params = (key) => ({
    Bucket: env.CIVIL_REVIEW_BUCKET,
    Key: "reviews/v1/" + key,
  });
  return {
    async put(key, path) {
      const size = (await stat(path)).size;
      const body = createReadStream(path);
      try {
        await s3.send(
          new PutObjectCommand({
            ...params(key),
            Body: body,
            ContentLength: size,
            IfNoneMatch: "*",
            ContentType: "application/octet-stream",
          }),
        );
      } catch (err) {
        // Content-addressed keys. Replaying a completed write never replaces it.
        if (err.$metadata?.httpStatusCode !== 412) throw err;
      } finally {
        body.destroy();
      }
    },
    async read(key) {
      const r = await s3.send(new GetObjectCommand(params(key)));
      return r.Body;
    },
  };
}

const active = `FROM civil_review_jobs j JOIN projects p ON p.id=j.project_id
 WHERE p.archived=FALSE AND p.data->>'createdAt'=j.created_at_value`;

export function civilStore(pool, objects) {
  return {
    objects,
    async list() {
      const r = await pool.query(`SELECT j.project_id ${active}
        AND (j.ready_version IS NULL OR j.checked_row IS DISTINCT FROM p.xmin::text)
        ORDER BY j.enrolled_at DESC`);
      return r.rows.map((row) => row.project_id);
    },
    async get(id) {
      const r = await pool.query(
        `SELECT p.data AS p, p.xmin::text AS stamp, j.plan, j.ready_version AS ready
          ${active} AND j.project_id=$1`,
        [id],
      );
      return r.rows[0];
    },
    async record(id, stamp, plan) {
      // A late download must not displace a more recent upload.
      const r = await pool.query(
        `UPDATE civil_review_jobs j SET plan=$3::jsonb, checked_row=NULL
        FROM projects p WHERE j.project_id=$1 AND p.id=j.project_id AND p.archived=FALSE
        AND p.xmin::text=$2 AND p.data->>'createdAt'=j.created_at_value
        AND (j.plan IS NULL OR j.plan->>'token' < $3::jsonb->>'token')`,
        [id, stamp, plan],
      );
      return r.rowCount === 1;
    },
    async finish(id, stamp, token, version) {
      await pool.query(
        `UPDATE civil_review_jobs j SET ready_version=$4,checked_row=$2
        FROM projects p WHERE j.project_id=$1 AND p.id=j.project_id AND p.archived=FALSE
        AND p.xmin::text=$2 AND p.data->>'createdAt'=j.created_at_value
        AND j.plan->>'token'=$3`,
        [id, stamp, token, version],
      );
    },
  };
}
