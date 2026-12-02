// Pro SWPPP's own addresses. A thread whose latest message came from a teammate (a rep
// answering a forward, Derek replying from his .com inbox) is being handled by the team, so
// it must not count as a buyer waiting on a reply.
const TEAM_DOMAINS = ['proswppp.com', 'proswppp.co'];

export function isTeamSender(fromHeader: string | null | undefined): boolean {
  const m = String(fromHeader || '').match(/<([^<>]+)>/);
  const address = (m ? m[1] : String(fromHeader || '')).trim().toLowerCase();
  const domain = address.split('@')[1] || '';
  return TEAM_DOMAINS.includes(domain);
}
