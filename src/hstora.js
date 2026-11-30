const BASE_HOST = 'https://hstora.com';
const PREFIX    = '/api/v1';

// HStoraは全部 {success: true, data: {...}} でラップするので剥がす
function unwrap(json) {
  if (json && typeof json === 'object' && 'data' in json && 'success' in json) return json.data;
  return json;
}

export function makeClient({ token }) {
  console.log('[hstora] TOKEN prefix:', token ? `${token.slice(0,7)}...(${token.length} chars)` : '!!! EMPTY !!!');

  async function api(path, { method = 'GET', query = '', body, idempotencyKey } = {}) {
    const upperMethod = method.toUpperCase();
    const bodyStr = body ? JSON.stringify(body) : '';
    const fullPath = `${PREFIX}${path}`;
    const url = query ? `${BASE_HOST}${fullPath}?${query}` : `${BASE_HOST}${fullPath}`;

    const headers = {
      'Authorization': `Bearer ${token}`,
      'Accept':        'application/json',
      'User-Agent':    'hstora-sniper/1.0',
    };
    if (bodyStr)        headers['Content-Type']    = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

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
    return unwrap(json);
  }

  return {
    async getProduct(id) {
      const p = await api(`/products/${encodeURIComponent(id)}`);
      return {
        id,
        raw: p,
        stock: Number(p?.stock_available ?? p?.stock ?? p?.quantity ?? p?.available ?? p?.inventory ?? 0) || 0,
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
        idempotencyKey: externalOrderId,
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
