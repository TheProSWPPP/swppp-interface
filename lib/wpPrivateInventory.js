import { readFileSync } from 'node:fs';

// Authenticated post and page lookup, including Trash. Only post IDs and
// schedule dates are retained. The public sync takes precedence once published.
const inventory = JSON.parse(readFileSync(new URL('./wpPrivateInventory.json', import.meta.url), 'utf8'));
const records = new Map();
for (const state of ['draft', 'trash', 'unavailable']) {
  for (const id of inventory[state]) records.set(id, { state, checkedAt: inventory.checkedAt });
}
for (const [id, scheduledAt] of Object.entries(inventory.scheduled)) {
  records.set(Number(id), { state: 'scheduled', scheduledAt, checkedAt: inventory.checkedAt });
}

export function wordpressCheck(row) {
  if (row.status !== 'draft' || new Date(row.created_at) > new Date(inventory.checkedAt)) return;
  return records.get(row.wordpress_post_id);
}
