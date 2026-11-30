import crypto from 'node:crypto';

const BASE_HOST = 'https://hstora.com';
const PREFIX    = '/api/v1';

function sha256Hex(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}
function hmacHex(secret, s) {
  return crypto.createHmac('sha256', secret).update(s).digest('hex');
}
function randNonce() {
  return crypto.randomBytes(16).toString('hex');
}

export function makeClient({ key, secret }) {
  async function api(path, { method = 'GET', query = '', body, idempotencyKey } = {}) {
    const upperMethod = method.toUpperCase();
    const bodyStr   = body ? JSON.stringify(body) : '';
    const bodyHash  = upperMethod === 'GET' ? '' : sha256Hex(bodyStr);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce     = randNonce();
    const fullPath  = `${PREFIX}${path}`;

    // canonical: METHOD\nPATH\nQUERY\nTIMESTAMP\nNONCE\nBODY_HASH  (末尾改行なし)
    const canonical = [upperMethod, fullPath, query, timestamp, nonce, bodyHash].join('\n');
    const signature = hmacHex(secret, canonical);

    const headers = {
      'X-API-Key':   key,
      'X-Timestamp': timestamp,
      'X-Nonce':     nonce,
      'X-Signature': signature,
      'Accept':      'application/json',
      'User-Agent':  'hstora-sniper/1.0',
    };
    if (bodyStr)        headers['Content-Type']   = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

    const url = query ? `${BASE_HOST}${fullPath}?${query}` : `${BASE_HOST}${fullPath}`;
    const res = await fetch(url, {
      method: upperMethod,
      headers,
      body: bodyStr || undefined,
    });

    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      const err = new Error(`HStora ${res.status} ${upperMethod} ${fullPath}: ${text?.slice(0, 400)}`);
      err.status = res.status; err.body = json;
      throw err;
    }
    return json;
  }

  return {
    async getProduct(id) {
      const p = await api(`/products/${encodeURIComponent(id)}`);
      return {
        id,
        raw: p,
        stock: Number(p?.stock ?? p?.quantity ?? p?.available ?? p?.inventory ?? 0) || 0,
        name:  p?.name ?? p?.title ?? id,
        price: Number(p?.price ?? p?.unit_price ?? 0),
      };
    },
    async balance() {
      const w = await api('/balance');
      return {
        balance: Number(w?.balance ?? 0) || 0,
        pending: Number(w?.pending_balance ?? 0) || 0,
        currency: w?.currency || 'USD',
      };
    },
    async createOrder(productId, qty, externalOrderId) {
      return api('/orders', {
        method: 'POST',
        body: {
          product_id: productId,
          quantity: qty,
          external_order_id: externalOrderId,
        },
        idempotencyKey: externalOrderId, // 同じ注文の重複発射を保険でブロック
      });
    },
    async getOrder(orderId) {
      return api(`/orders/${encodeURIComponent(orderId)}`);
    },
    async lookupOrder(externalOrderId) {
      return api('/orders/lookup', {
        query: `external_order_id=${encodeURIComponent(externalOrderId)}`,
      });
    },
  };
}
