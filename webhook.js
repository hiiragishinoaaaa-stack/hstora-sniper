const WH   = process.env.DISCORD_WEBHOOK;
const MENT = process.env.DISCORD_MENTION || '';

async function post(payload) {
  if (!WH) return;
  const res = await fetch(WH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    try { console.error('[webhook]', res.status, await res.text()); } catch {}
  }
}

function codeField(label, value) {
  if (!value) return null;
  // 三重バッククォートで囲むとDiscordモバイルで長押しコピーが1タップ
  return { name: label, value: `\`\`\`\n${value}\n\`\`\``, inline: false };
}

export async function notifyRestock(snap, extra = {}) {
  await post({
    content: `🔥 **restock** — ${snap.name}  $${snap.price}  stock ${snap.stock}`,
    embeds: [{
      color: 0xff6a00,
      fields: [
        { name: 'product', value: snap.name, inline: true },
        { name: 'price',   value: `$${snap.price}`, inline: true },
        { name: 'stock',   value: String(snap.stock), inline: true },
        ...(extra.note ? [{ name: 'note', value: extra.note, inline: false }] : []),
      ],
      timestamp: new Date().toISOString(),
    }],
  });
}

export async function notifyBuy({ snap, qty, spent, balanceAfter, orderId, status }) {
  await post({
    content: `✅ **auto-bought** — ${snap.name} ×${qty}`,
    embeds: [{
      color: 0x22c55e,
      fields: [
        { name: 'spent',    value: `$${spent.toFixed(2)}`, inline: true },
        { name: 'balance→', value: `$${balanceAfter.toFixed(2)}`, inline: true },
        { name: 'order',    value: String(orderId ?? '?'), inline: true },
        { name: 'status',   value: String(status ?? '?'), inline: true },
      ],
      timestamp: new Date().toISOString(),
    }],
  });
}

export async function notifyAccount(acc, meta) {
  const fields = [];
  if (acc.id)     fields.push(codeField('ID',       acc.id));
  if (acc.pw)     fields.push(codeField('PW',       acc.pw));
  if (acc.mail)   fields.push(codeField('Mail',     acc.mail));
  if (acc.mailPw) fields.push(codeField('Mail PW',  acc.mailPw));
  if (acc.twoFa)  fields.push(codeField('2FA',      acc.twoFa));
  if (acc.token)  fields.push(codeField('Token',    acc.token));

  await post({
    content: `${MENT ? MENT + ' ' : ''}📦 **${meta.product}** — #${meta.index}/${meta.total}  (order ${meta.orderId})`,
    embeds: [{
      color: 0x8b5cf6,
      title: acc.id ? `アカウント ${acc.id}` : `アカウント #${meta.index}`,
      fields: fields.filter(Boolean),
      footer: { text: `order ${meta.orderId}` },
      timestamp: new Date().toISOString(),
    }],
  });
}

export async function notifyError(title, desc) {
  await post({
    embeds: [{
      color: 0xef4444,
      title,
      description: `\`\`\`\n${String(desc).slice(0, 1800)}\n\`\`\``,
      timestamp: new Date().toISOString(),
    }],
  });
}
