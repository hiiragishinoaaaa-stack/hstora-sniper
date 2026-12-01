import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { makeClient } from './hstora.js';
import { parseAccounts, extractDeliveryText } from './parser.js';
import {
  notifyRestock, notifyBuy, notifyAccount, notifyError,
  notifyPriceChange, notifyStockDrop,
} from './webhook.js';

const TOKEN = process.env.HSTORA_TOKEN;
const PRODUCT_IDS = (process.env.HSTORA_PRODUCT_IDS || '2808,1202').split(',').map(s => s.trim()).filter(Boolean);
const POLL_MS   = Number(process.env.HSTORA_POLL_MS || 15_000);
const MAX_PRICE = Number(process.env.HSTORA_MAX_PRICE || 3);
const MAX_QTY   = Number(process.env.HSTORA_MAX_QTY || 9999);
const RESERVE   = Number(process.env.HSTORA_RESERVE || 0);
const DRY_RUN   = process.env.HSTORA_DRY_RUN === '1';
// 購入は明示的にONにしない限りやらない。初期状態は通知だけ
const AUTO_BUY  = process.env.HSTORA_AUTO_BUY === '1';
const VERBOSE   = process.env.HSTORA_VERBOSE === '1'; // default off now

const STATE_FILE = './state.json';
const COOLDOWN_MS = 3 * 60_000;

const hs = makeClient({ token: TOKEN });

const lastStock = new Map();
const lastPrice = new Map();
const inflight  = new Set();
const boughtAt  = new Map();

async function loadState() {
  try {
    const s = JSON.parse(await fs.readFile(STATE_FILE, 'utf8'));
    for (const [k, v] of Object.entries(s.lastStock || {})) lastStock.set(k, v);
    for (const [k, v] of Object.entries(s.lastPrice || {})) lastPrice.set(k, v);
    for (const [k, v] of Object.entries(s.boughtAt  || {})) boughtAt.set(k, v);
  } catch {}
}
async function saveState() {
  try {
    const s = {
      lastStock: Object.fromEntries(lastStock),
      lastPrice: Object.fromEntries(lastPrice),
      boughtAt:  Object.fromEntries(boughtAt),
    };
    await fs.writeFile(STATE_FILE, JSON.stringify(s, null, 2));
  } catch (e) { console.error('[state] save fail:', e.message); }
}

async function handleOrderDelivery(snap, orderId) {
  let order;
  try { order = await hs.getOrder(orderId); }
  catch (e) {
    await notifyError('order fetch failed', `${orderId}\n${e.message}`);
    return;
  }

  const raw = extractDeliveryText(order);
  if (!raw) {
    await notifyError('delivery empty', `order ${orderId} の納品テキストが見つからない。/orders/${orderId} の実レスポンス構造を調整必要`);
    return;
  }

  const accounts = parseAccounts(raw);
  if (!accounts.length) {
    await notifyError('parse 0 accounts', `order ${orderId}\n${raw.slice(0, 500)}`);
    return;
  }

  for (let i = 0; i < accounts.length; i++) {
    await notifyAccount(accounts[i], {
      product: snap.name,
      orderId,
      index: i + 1,
      total: accounts.length,
    });
    await new Promise(r => setTimeout(r, 400));
  }
}

async function buyFlow(snap) {
  if (snap.price <= 0 || snap.price > MAX_PRICE) {
    await notifyRestock(snap, { note: `price gate: $${snap.price} > $${MAX_PRICE}, skip` });
    return;
  }

  let wallet;
  try { wallet = await hs.balance(); }
  catch (e) { await notifyError('balance fetch failed', e.message); return; }
  const balance = wallet.balance;

  const spendable  = Math.max(0, balance - RESERVE);
  const affordable = Math.floor(spendable / snap.price);
  const qty = Math.min(snap.stock, affordable, MAX_QTY);

  if (qty < 1) {
    await notifyRestock(snap, { note: `insufficient: balance $${balance} / price $${snap.price}` });
    return;
  }

  await notifyRestock(snap, { note: `buying ×${qty}  ($${(snap.price * qty).toFixed(2)})` });

  const externalId = `sniper-${snap.id}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

  if (DRY_RUN) {
    await notifyBuy({
      snap, qty,
      spent: snap.price * qty,
      balanceAfter: balance - snap.price * qty,
      orderId: 'DRY_RUN', status: 'simulated',
    });
    boughtAt.set(snap.id, Date.now());
    await saveState();
    return;
  }

  let order;
  try { order = await hs.createOrder(snap.id, qty, externalId); }
  catch (e) { await notifyError('order create failed', `qty=${qty}\next=${externalId}\n${e.message}`); return; }

  const orderId = order?.id ?? order?.order_id ?? '?';
  const status  = order?.status ?? order?.state ?? 'created';
  boughtAt.set(snap.id, Date.now());
  await saveState();

  await notifyBuy({
    snap, qty,
    spent: snap.price * qty,
    balanceAfter: balance - snap.price * qty,
    orderId, status,
  });

  for (const wait of [1000, 2000, 4000, 8000]) {
    await new Promise(r => setTimeout(r, wait));
    try {
      const full = await hs.getOrder(orderId);
      const raw  = extractDeliveryText(full);
      if (raw) { await handleOrderDelivery(snap, orderId); return; }
    } catch {}
  }
  await handleOrderDelivery(snap, orderId);
}

async function pollOnce() {
  for (const id of PRODUCT_IDS) {
    try {
      const now  = await hs.getProduct(id);
      const prevStock = lastStock.get(id);
      const prevPrice = lastPrice.get(id);
      lastStock.set(id, now.stock);
      lastPrice.set(id, now.price);

      if (VERBOSE) {
        console.log(`[poll ${id}] stock=${now.stock} (prev=${prevStock ?? 'none'}) price=$${now.price} (prev=$${prevPrice ?? 'none'}) name="${now.name}"`);
      }

      await saveState();

      // 価格変動通知: ベースライン設定済み & 価格変わった
      if (prevPrice !== undefined && prevPrice !== now.price && now.price > 0) {
        await notifyPriceChange(now, prevPrice);
      }

      // 在庫変動通知
      if (prevStock !== undefined) {
        // 0 → >0 = restock
        if (prevStock <= 0 && now.stock > 0) {
          await notifyRestock(now, { note: AUTO_BUY ? 'auto-buy enabled' : 'notify only (手動購入)' });
          // AUTO_BUY=1 かつ 価格ガードpass かつ クールダウン済みなら購入
          if (AUTO_BUY && !inflight.has(id) && (Date.now() - (boughtAt.get(id) || 0)) >= COOLDOWN_MS) {
            inflight.add(id);
            try { await buyFlow(now); }
            finally { inflight.delete(id); }
          }
        }
        // >0 → 減った = 誰かが買った（軽通知）
        else if (prevStock > now.stock && now.stock >= 0) {
          await notifyStockDrop(now, prevStock);
        }
      }
    } catch (e) {
      console.error(`[poll ${id}]`, e.status, e.message);
      if (e.status === 401 || e.status === 403) {
        await notifyError('auth failed', `${e.message}`);
      }
      if (e.status === 404) {
        await notifyError('product not found', `product ${id} が見つからない、URLから抜いたidが正しいか確認`);
      }
    }
  }
}

async function main() {
  if (!TOKEN || !PRODUCT_IDS.length || !process.env.DISCORD_WEBHOOK) {
    console.error('missing env: HSTORA_TOKEN / HSTORA_PRODUCT_IDS / DISCORD_WEBHOOK');
    process.exit(1);
  }
  await loadState();
  console.log(`hstora-sniper up — products=${PRODUCT_IDS.join(',')} max=$${MAX_PRICE} poll=${POLL_MS}ms auto_buy=${AUTO_BUY} dry=${DRY_RUN}`);
  await pollOnce().catch(() => {});
  setInterval(() => { pollOnce().catch(() => {}); }, POLL_MS);
}
main();
