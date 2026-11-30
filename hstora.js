import crypto from 'node:crypto';

const BASE = 'https://hstora.com/api/v1';

function sign(secret, method, path, bodyStr, ts) {
  const payload = `${ts}\n${method.toUpperCase()}\n/api/v1${path}\n${bodyStr}`;
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function makeClient({ key, secret }) {
  async function api(path, { method = 'GET', body } = {}) {
    const ts = Math.floor(Date.now() / 1000).toString();
    const bodyStr = body ? JSON.stringify(body) : '';
    const signature = sign(secret, method, path, bodyStr, ts);
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'X-HS-Key': key,
        'X-HS-Timestamp': ts,
        'X-HS-Signature': signature,
        'User-Agent': 'hstora-sniper/1.0',
      },
      body: bodyStr || undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      const err = new Error(`HStora ${res.status} ${method} ${path}: ${text?.slice(0, 400)}`);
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
    async wallet() {
      const w = await api('/wallet');
      return Number(w?.balance ?? w?.amount ?? w?.available ?? 0) || 0;
    },
    async createOrder(productId, qty) {
      return api('/orders', {
        method: 'POST',
        body: { items: [{ product_id: productId, quantity: qty }], payment_method: 'wallet' },
      });
    },
    async getOrder(orderId) {
      return api(`/orders/${encodeURIComponent(orderId)}`);
    },
  };
}
