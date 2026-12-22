const sources = ['projectAddress', 'latitude', 'longitude', 'state', 'county', 'city', 'civilDrawingsLink', 'folderLink'];
const reviewedKeys = ['status', 'plansUploaded', 'isIndustrial', 'landDisturbanceArea', ...sources];
const same = (a,b) => (a ?? null) === (b ?? null);
const placeholder = v => /^(?:unknown|unavailable|not found|none|null|undefined|tbd|pending|n\/?a)$/i.test(v.trim());
const blank = v => String(v ?? '').trim() === '';

export function verificationSnapshot(project) {
  return Object.fromEntries(reviewedKeys.map(k => [k, project[k] ?? null]));
}

// Called with the locked database row, including when a PDF edit changes a site field.
export function checkPlanVerification(current, next, expected) {
  const approval = next.status === 'Approved for Generation' && current.status !== next.status;
  const signing = next.plansUploaded === true && current.plansUploaded !== true;
  const changed = sources.filter(k => !same(current[k], next[k]));
  // The generation callback records the new output folder and may fill a county that was blank when it was approved.
  // Neither is a new plan source.
  const provisioned = current.status === 'Approved for Generation' &&
    ['Generated', 'Generation Incomplete', 'Generation Failed'].includes(next.status) &&
    changed.every(k => blank(current[k]) && !blank(next[k]) && (k === 'folderLink' ||
      k === 'county' && typeof next[k] === 'string' && /[a-z]{2}/i.test(next[k]) && !placeholder(next[k]) && expected?.status === current.status && Object.hasOwn(expected, k)));
  const reset = changed.length > 0 && !provisioned;
  if (approval || signing) {
    const stale = reviewedKeys.filter(k => !Object.hasOwn(expected || {}, k) || !same(expected[k], current[k]));
    if (stale.length || reset || (approval && (current.plansUploaded !== true || next.plansUploaded !== true || next.isIndustrial))) {
      throw Object.assign(new Error('Plan verification changed. Reload the order and verify the current site and drawings before approval.'), {
        status: 409, code: 'plan_verification_required', project: current, conflicts: stale
      });
    }
  }
  if (reset && next.plansUploaded) return { ...next, plansUploaded: false };
  return next;
}
