import { expect, it } from 'vitest';
import { wordpressCheck } from '../wpPrivateInventory.js';

it('applies the dated check only to the same saved draft ID',()=>{
  const row = {status:'draft',wordpress_post_id:12980,created_at:'2026-11-16'};
  expect(wordpressCheck(row)?.state).toBe('trash');
  expect(wordpressCheck({...row,status:'published'})).toBeUndefined();
  expect(wordpressCheck({...row,created_at:'2099-01-01'})).toBeUndefined();
  expect(wordpressCheck({...row,wordpress_post_id:12386})?.state).toBe('unavailable');
  expect(wordpressCheck({...row,wordpress_post_id:14090})?.state).toBe('draft');
  expect(wordpressCheck({...row,wordpress_post_id:13277})?.scheduledAt).toBe('2026-12-24T11:00:00Z');
  expect(wordpressCheck({...row,wordpress_post_id:123456789})).toBeUndefined();
});
