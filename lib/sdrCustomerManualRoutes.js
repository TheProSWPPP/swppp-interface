// Read-only pending/preview + guarded admin test-send routes for existing-customer manual outreach.
// Automatic sending to Derek remains OFF unless explicitly enabled in sdr_settings or env.
import {
  buildCustomerManualDigestEmail,
  loadCustomerManualConfig,
  listPendingManualCustomers,
  sendCustomerManualTestEmail,
} from './sdrCustomerManualDigest.js';

export function registerSdrCustomerManualRoutes(
  app,
  {
    pool,
    companyId = process.env.SDR_CRM_COMPANY_ID || null,
    notify = null,
    leadVisibilityScope = () => ({ requires: false }),
    loadConfig = () => loadCustomerManualConfig(pool),
  },
) {
  app.get('/api/sdr/customer-manual/pending', async (req, res) => {
    if (!req.sdrUser?.sub) return res.status(401).json({ error: 'Unauthorized' });
    if (!pool) return res.status(503).json({ error: 'Database not configured' });
    try {
      const cfg = await loadConfig();
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
      const vis = leadVisibilityScope(req.sdrUser, 's');
      const result = await listPendingManualCustomers(pool, {
        companyId,
        startDateGraceDays: cfg.startDateGraceDays,
        limit,
        visibilityScope: vis,
      });
      res.set('Cache-Control', 'no-store');
      return res.json({
        enabled: cfg.enabled,
        sender: cfg.sender,
        recipient: cfg.recipient,
        pipedriveFilterUrl: cfg.pipedriveFilterUrl,
        sdrListUrl: cfg.sdrListUrl,
        ...result,
      });
    } catch (err) {
      console.error('GET /api/sdr/customer-manual/pending error:', err);
      return res.status(503).json({ error: 'Pending customer outreach list temporarily unavailable' });
    }
  });

  app.get('/api/sdr/customer-manual/preview', async (req, res) => {
    if (!req.sdrUser?.sub) return res.status(401).json({ error: 'Unauthorized' });
    if (req.sdrUser.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    if (!pool) return res.status(503).json({ error: 'Database not configured' });
    try {
      const cfg = await loadConfig();
      const importLabel = typeof req.query.importLabel === 'string' && req.query.importLabel.trim()
        ? req.query.importLabel.trim().slice(0, 80)
        : null;
      const isTest = req.query.test !== '0';
      const { total, leads } = await listPendingManualCustomers(pool, {
        companyId,
        startDateGraceDays: cfg.startDateGraceDays,
        limit: cfg.maxCards,
      });
      const email = buildCustomerManualDigestEmail({
        leads,
        totalCount: total,
        importLabel,
        pipedriveFilterUrl: cfg.pipedriveFilterUrl,
        sdrListUrl: cfg.sdrListUrl,
        maxCards: cfg.maxCards,
        isTest,
      });
      res.set('Cache-Control', 'no-store');
      return res.json({
        enabled: cfg.enabled,
        sender: cfg.sender,
        recipient: cfg.recipient,
        count: total,
        shown: email.shownCount,
        leads,
        ...email,
      });
    } catch (err) {
      console.error('GET /api/sdr/customer-manual/preview error:', err);
      return res.status(503).json({ error: 'Customer outreach preview temporarily unavailable' });
    }
  });

  app.post('/api/sdr/customer-manual/send-test', async (req, res) => {
    if (!req.sdrUser?.sub) return res.status(401).json({ error: 'Unauthorized' });
    if (req.sdrUser.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    if (!pool) return res.status(503).json({ error: 'Database not configured' });
    try {
      const cfg = await loadConfig();
      const to = req.body?.to;
      const importLabel = typeof req.body?.importLabel === 'string' && req.body.importLabel.trim()
        ? req.body.importLabel.trim().slice(0, 80)
        : null;
      const result = await sendCustomerManualTestEmail(pool, {
        notify,
        to,
        sender: cfg.sender,
        allowTeamRecipient: false,
        companyId,
        importLabel,
        pipedriveFilterUrl: cfg.pipedriveFilterUrl,
        sdrListUrl: cfg.sdrListUrl,
        startDateGraceDays: cfg.startDateGraceDays,
        maxCards: cfg.maxCards,
      });
      return res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 500;
      if (status >= 500) console.error('POST /api/sdr/customer-manual/send-test error:', err);
      return res.status(status).json({ error: err.message || 'Failed to send test email', code: err?.code });
    }
  });
}
