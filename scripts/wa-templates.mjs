// WhatsApp templates (docs/whatsapp-templates.json) at 360dialog: shows their status; with "submit", sends Meta the ones not there yet.
// "edit <name>" sends Meta the file's text for one that exists (reviewed again; once a day; not while it is pending).
//   npx firebase functions:secrets:access D360_API_KEY@2 --project prod | node scripts/wa-templates.mjs [submit | edit <name>]
import { readFileSync } from 'node:fs';

const key = readFileSync(0, 'utf8').trim();
const wanted = JSON.parse(readFileSync(new URL('../docs/whatsapp-templates.json', import.meta.url)));
async function api(method, path, body) {
  const r = await fetch('https://waba-v2.360dialog.io' + path, { method, headers: { 'D360-API-KEY': key, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(j).slice(0, 400)}`);
  return j;
}
const live = (await api('GET', '/message_templates?limit=100')).data;
for (const t of wanted) {
  const cur = live.find((x) => x.name === t.name && x.language === (t.lang || 'he'));
  if (cur) {
    const same = cur.components.find((c) => c.type === 'BODY')?.text === t.text;
    if (process.argv[2] === 'edit' && process.argv[3] === t.name && !same) {
      const r = await api('POST', `/v1/configs/templates/${cur.id}`, { components: [{ type: 'BODY', text: t.text, example: { body_text: [t.example] } }] })
        .catch((e) => 'ERROR ' + e.message);
      console.log(t.name, 'edit sent:', JSON.stringify(r).slice(0, 400));
    } else console.log(t.name, cur.status, cur.category, same ? '' : '(TEXT DIFFERS from the file)');
  } else if (process.argv[2] === 'submit') {
    const r = await api('POST', '/message_templates', { name: t.name, language: t.lang || 'he', category: 'UTILITY', components: [{ type: 'BODY', text: t.text, example: { body_text: [t.example] } }] })
      .catch((e) => ({ status: 'ERROR ' + e.message }));
    console.log(t.name, 'submitted:', r.status, r.category || '');
  } else console.log(t.name, 'not submitted');
}
