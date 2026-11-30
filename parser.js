// 納品テキストから1アカウントずつ抜き出す
// 対応フィールド: ID / PW / Mail / Mail PW / 2FA / Token
const FIELDS = [
  { key: 'id',      re: /^\s*ID\s*[:：]\s*(.+?)\s*$/im },
  { key: 'pw',      re: /^\s*PW\s*[:：]\s*(.+?)\s*$/im },
  { key: 'mail',    re: /^\s*Mail\s*[:：]\s*(.+?)\s*$/im },
  { key: 'mailPw',  re: /^\s*Mail\s*PW\s*[:：]\s*(.+?)\s*$/im },
  { key: 'twoFa',   re: /^\s*2FA\s*[:：]\s*(.+?)\s*$/im },
  { key: 'token',   re: /^\s*Token\s*[:：]\s*([\s\S]+?)(?=^\s*(?:ID|PW|Mail|2FA|Token)\s*[:：]|$(?![\r\n]))/im },
];

export function parseAccounts(raw) {
  if (!raw) return [];
  const text = String(raw).replace(/\r\n/g, '\n');

  const blocks = text.split(/(?=^\s*ID\s*[:：])/im).map(s => s.trim()).filter(Boolean);
  const accounts = [];
  for (const block of blocks) {
    const acc = {};
    for (const { key, re } of FIELDS) {
      const m = block.match(re);
      if (m) acc[key] = m[1].replace(/\s+/g, '').trim();
    }
    if (acc.id || acc.token) accounts.push(acc);
  }
  return accounts;
}

export function extractDeliveryText(order) {
  const cands = [
    order?.delivery,
    order?.delivered_content,
    order?.content,
    order?.items?.[0]?.delivery,
    order?.items?.[0]?.content,
    Array.isArray(order?.items)
      ? order.items.flatMap(i => [i?.delivery, i?.content, i?.data]).filter(Boolean).join('\n\n')
      : null,
  ].filter(Boolean);
  return cands.find(x => typeof x === 'string' && x.length > 0) || '';
}
