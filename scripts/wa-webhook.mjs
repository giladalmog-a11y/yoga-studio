// Shows or sets the address 360dialog sends incoming WhatsApp messages to. Both keys come from Secret Manager, never from the command line:
//   (npx firebase functions:secrets:access D360_API_KEY@2 --project prod; echo; npx firebase functions:secrets:access WA_WEBHOOK_TOKEN --project prod) 2>/dev/null | node scripts/wa-webhook.mjs [set]
import { readFileSync } from 'node:fs';
const [key, token] = readFileSync(0, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
if (!key || !token) { console.error('Two keys are expected on stdin (see the comment at the top).'); process.exit(1); }
const url = 'https://europe-west1-yoga-d9bd8.cloudfunctions.net/whatsappWebhook';
const set = process.argv[2] === 'set';
const r = await fetch('https://waba-v2.360dialog.io/v1/configs/webhook', {
  method: set ? 'POST' : 'GET', headers: { 'D360-API-KEY': key, 'content-type': 'application/json' },
  ...(set && { body: JSON.stringify({ url, headers: { Authorization: `Bearer ${token}` } }) }),
});
console.log(r.status, (await r.text()).replaceAll(token, '…').replaceAll(key, '…'));
