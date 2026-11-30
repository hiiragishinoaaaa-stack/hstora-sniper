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

let diagPrinted = false;

export function makeClient({ key, secret }) {
  // 起動時診断: env変数の形がちゃんとしてるか
  console.log('[hstora] KEY prefix:',    key    ? `${key.slice(0,7)}...(${key.length} chars)`    : '!!! EMPTY !!!');
  console.log('[hstora] SECRET prefix:', secret ? `${secret.slice(0,7)}...(${secret.length} chars)` : '!!! EMPTY !!!');

  async function api(path, { method = 'GET', query = '', body, idempotencyKey } = {}) {
    const upperMethod = method.toUpperCase();
    const bodyStr   = body ? JSON.stringify(body) : '';
    const bodyHash  = upperMethod === 'GET' ? '' : sha256Hex(bodyStr);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce     = randNonce();
    const fullPath  = `${PREFIX}${path}`;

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
    if (bodyStr)        headers['Content-Type']    = 'application/json';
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

    // 初回401診断ダンプ
    if (!res.ok && res.status === 401 && !diagPrinted) {
      diagPrinted = true;
      console.log('===== HSTORA 401 DIAGNOSTIC =====');
      console.log('URL:', url);
      console.log('METHOD:', upperMethod);
      console.log('CANONICAL (JSON escaped):');
      console.log(JSON.stringify(canonical));
      console.log('CANONICAL (raw, between <<< >>>):');
      console.log('<<<');
      console.log(canonical);
      console.log('>>>');
      console.log('Headers sent:');
      console.log(JSON.stringify({
        'X-API-Key':   headers['X-API-Key']   ? `${headers['X-API-Key'].slice(0,10)}...` : '!EMPTY!',
        'X-Timestamp': headers['X-Timestamp'],
        'X-Nonce':     headers['X-Nonce'],
        'X-Signature': `${signature.slice(0,16)}...(${signature.length} chars)`,
      }, null, 2));
      console.log('Response status:', res.status);
      console.log('Response headers:', JSON.stringify(Object.fromEntries(res.headers.entries()), null, 2));
      console.log('Response body:', text.slice(0, 500));
      console.log('===== END DIAGNOSTIC =====');
    }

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
